// Use the current checkout's checked settings for every deployment.
import { deepStrictEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deploymentSettings, wranglerConfig, wranglerFile } from "./settings.mjs";

const gate = fileURLToPath(new URL("..", import.meta.url));
const repo = path.resolve(gate, "../../..");

function run(command, args, cwd, env = process.env, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error || result.status !== 0) throw new Error(`${command} failed.`);
  return result.stdout;
}

function pnpm(args, cwd, env, capture = false) {
  if (process.platform !== "win32") return run("pnpm", args, cwd, env, capture);
  const entry = process.env.npm_execpath;
  if (entry && /\.exe$/i.test(entry)) return run(entry, args, cwd, env, capture);
  if (!entry || !/\.[cm]?js$/i.test(entry))
    throw new Error("Run this command through pnpm using its Node.js installation.");
  return run(process.execPath, [entry, ...args], cwd, env, capture);
}

function verifyTunnels(live, test, configFile) {
  function tunnels(settings) {
    return settings.computers.map(({ vpcServiceId }) => {
      let said;
      try {
        said = pnpm(
          [
            "exec",
            "wrangler",
            "vpc",
            "service",
            "get",
            "--service-id",
            vpcServiceId,
            "-c",
            configFile,
          ],
          gate,
          { ...process.env, NO_COLOR: "1" },
          true,
        );
      } catch {
        throw new Error("Could not verify the Cloudflare VPC tunnels. Deploy stopped.");
      }
      const ids = [
        ...said.matchAll(
          /^\s*Tunnel ID: ([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})[ \t]*\r?$/gim,
        ),
      ];
      if (ids.length !== 1)
        throw new Error("Could not verify the Cloudflare VPC tunnels. Deploy stopped.");
      return ids[0][1].toLowerCase();
    });
  }
  const liveTunnels = new Set(tunnels(live));
  if (tunnels(test).some((id) => liveTunnels.has(id)))
    throw new Error("Test and live VPC services share a Cloudflare tunnel. Deploy stopped.");
}

function verifyArchivedCode(dir, settings) {
  // The archived runtime must accept today's Worker settings and binding contract.
  const source = `
    import { loadSettings, wranglerConfig } from "./scripts/settings.mjs";
    const old = wranglerConfig(loadSettings("../settings.test.json"), "test");
    console.log(JSON.stringify({ durable: old.durable_objects, migrations: old.migrations }));
  `;
  try {
    const old = JSON.parse(
      run(process.execPath, ["--input-type=module", "-e", source], dir, process.env, true),
    );
    const current = wranglerConfig(settings, "test");
    deepStrictEqual(old.durable, current.durable_objects);
    if (!Array.isArray(old.migrations)) throw new Error();
    deepStrictEqual(old.migrations, current.migrations.slice(0, old.migrations.length));
    if (
      current.migrations
        .slice(old.migrations.length)
        .some((step) =>
          Object.keys(step).some(
            (key) => !["tag", "new_classes", "new_sqlite_classes"].includes(key),
          ),
        )
    )
      throw new Error();
  } catch {
    throw new Error(
      "The archived code is incompatible with today's settings or Durable Objects. Fix forward.",
    );
  }
}

function deploy(dir, environment, settingsFile, settings, rollback = false) {
  const env = {
    ...process.env,
    MESHROUTER_SETTINGS: settingsFile,
    MESHROUTER_GATE: "1",
    VITE_HOSTED_APP_URL: settings.origin,
  };
  const configFile = environment === "test" ? "wrangler.test.jsonc" : "wrangler.jsonc";
  const currentConfigPath = path.join(gate, configFile);
  writeFileSync(currentConfigPath, wranglerFile(settings, environment), { mode: 0o600 });
  pnpm(["exec", "vp", "build"], path.resolve(dir, "../meshrouter/apps/web"), env);
  pnpm(["assets"], dir, env);
  pnpm(["typecheck"], dir, env);
  pnpm(["test"], dir, env);

  const live = deploymentSettings("live").settings;
  const testFile = path.resolve(gate, "../settings.test.json");
  const test = existsSync(testFile) ? deploymentSettings("test").settings : null;
  if (test) verifyTunnels(live, test, currentConfigPath);
  try {
    deepStrictEqual(deploymentSettings(environment).settings, settings);
    deepStrictEqual(deploymentSettings("live").settings, live);
    if ((test !== null) !== existsSync(testFile)) throw new Error();
    if (test) deepStrictEqual(deploymentSettings("test").settings, test);
  } catch {
    throw new Error(
      "Hosting settings changed or the test site is no longer isolated. Start again.",
    );
  }

  if (rollback) {
    const config = wranglerConfig(settings, environment);
    // A code rollback leaves the deployed migration tag and storage intact. With a
    // migrations array Wrangler can replay the entire history for an unknown tag.
    delete config.migrations;
    delete config.build;
    writeFileSync(path.join(dir, configFile), JSON.stringify(config), { mode: 0o600 });
  } else {
    run(
      process.execPath,
      ["scripts/settings.mjs", "unchanged", environment],
      gate,
      process.env,
      true,
    );
  }
  // Without the option the Gate Durable Object can run its old code for up to 5 more minutes.
  const atOnce = ["--durable-objects-code-update-mode", "immediate"];
  pnpm(["exec", "wrangler", "deploy", "-c", configFile, ...atOnce], dir, env);
}

try {
  if (Object.hasOwn(process.env, "MESHROUTER_SETTINGS"))
    throw new Error(
      "Unset MESHROUTER_SETTINGS. Release commands use the fixed settings file for each site.",
    );
  const [command, revision, ...extra] = process.argv.slice(2);
  const environment = command === "rollback" ? "test" : command;
  if (
    !["live", "test", "rollback"].includes(command) ||
    extra.length ||
    (command === "rollback" ? !revision : Boolean(revision))
  )
    throw new Error(
      "Usage: release.mjs live|test, or release.mjs rollback <previous-test-revision>",
    );

  const { file, settings } = deploymentSettings(environment);
  if (!revision) deploy(gate, environment, file, settings);
  else {
    const resolved = run(
      "git",
      ["rev-parse", "--verify", "--end-of-options", revision + "^{commit}"],
      repo,
      process.env,
      true,
    ).trim();
    const temp = mkdtempSync(path.join(tmpdir(), "meshrouter-rollback-"));
    try {
      const archive = path.join(temp, "source.tar");
      run("git", ["archive", "--format=tar", "-o", archive, resolved], repo);
      run("tar", ["-xf", archive], temp);
      const oldGate = path.join(temp, "apps/ai/gate");
      const testFile = path.join(temp, "apps/ai/settings.test.json");
      writeFileSync(testFile, JSON.stringify(settings), { mode: 0o600 });
      verifyArchivedCode(oldGate, settings);
      pnpm(["install", "--frozen-lockfile"], path.resolve(oldGate, "../meshrouter"), process.env);
      pnpm(["install", "--frozen-lockfile"], oldGate, process.env);
      deploy(oldGate, "test", testFile, settings, true);
    } catch (error) {
      throw new Error(`Rollback stopped. ${error.message}`);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
