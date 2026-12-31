import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const source = fileURLToPath(new URL("../..", import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const live = {
  origin: "https://live.example.net",
  workerName: "example-live",
  firebase: {
    projectId: "live-example",
    apiKey: "example-public-live",
    authDomain: "live.example.net",
  },
  allowedEmails: ["current@example.net"],
  computers: [{ id: "pc", label: "Live", vpcServiceId: "live-service" }],
};
const test = {
  ...live,
  origin: "https://test.example.net",
  workerName: "example-test",
  firebase: {
    projectId: "test-example",
    apiKey: "example-public-test",
    authDomain: "test.example.net",
  },
  voiceSecret: "GROQ_API_KEY_TEST",
  computers: [
    { id: "pc", label: "Test", vpcServiceId: "test-service", tokenSecret: "MESH_TOKEN_TEST_PC" },
  ],
};

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "gate-release-test-"));
  dirs.push(root);
  const ai = path.join(root, "apps/ai");
  const gate = path.join(ai, "gate");
  const bin = path.join(root, "bin");
  const record = path.join(root, "deploy.json");
  mkdirSync(bin);
  for (const f of [
    "gate/scripts/release.mjs",
    "gate/scripts/settings.mjs",
    "gate/src/settings.ts",
    "ops/install-iphone.sh",
    "ops/testflight.sh",
    "meshrouter/apps/mac/build.sh",
    "meshrouter/apps/mac/release.sh",
    "meshrouter/scripts/lib/hosting-settings-schema.ts",
    "meshrouter/scripts/lib/hosting-people.ts",
    "meshrouter/packages/contracts/src/legacyNames.ts",
    "meshrouter/packages/contracts/src/names.ts",
  ]) {
    mkdirSync(path.dirname(path.join(ai, f)), { recursive: true });
    cpSync(path.join(source, f), path.join(ai, f));
  }
  mkdirSync(path.join(ai, "meshrouter/apps/web"), { recursive: true });
  mkdirSync(path.join(ai, "meshrouter/apps/mobile"), { recursive: true });
  writeFileSync(path.join(ai, "meshrouter/apps/web/fixture"), "");
  writeFileSync(path.join(ai, "settings.json"), JSON.stringify(live));
  writeFileSync(path.join(ai, "settings.test.json"), JSON.stringify(test));

  // Both the build and Wrangler stand-ins are local. Only a deploy records a payload.
  writeFileSync(
    path.join(bin, "pnpm"),
    `#!/bin/sh
exec "${process.execPath}" "${path.join(bin, "stand-in.mjs")}" "$@"
`,
    { mode: 0o700 },
  );
  writeFileSync(
    path.join(bin, "stand-in.mjs"),
    `
    import { readFileSync, writeFileSync } from "node:fs";
    const args = process.argv.slice(2);
    if (args[1] !== "wrangler") process.exit(0);
    if (args[2] === "vpc") {
      const prefix = args.includes("live-service") || process.env.SHARED_TUNNEL ? "a" : "b";
      if (!process.env.MISSING_TUNNEL) console.log("   Tunnel ID: " + prefix.repeat(8) + "-0000-0000-0000-000000000000");
    } else if (args[2] === "deploy" && args.join(" ").endsWith("--durable-objects-code-update-mode immediate")) {
      const text = readFileSync(args[4], "utf8").replace(/^\\/\\/[^\\n]*\\n/, "");
      writeFileSync(process.env.RECORD, text);
    } else process.exit(1);
  `,
  );
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    RECORD: record,
    npm_execpath: path.join(bin, "stand-in.mjs"),
  };
  delete (env as NodeJS.ProcessEnv).MESHROUTER_SETTINGS;
  const run = (file: string, args: string[], extra = {}) =>
    spawnSync(process.execPath, [`scripts/${file}.mjs`, ...args], {
      cwd: gate,
      env: { ...env, ...extra },
      encoding: "utf8",
    });
  const git = (...args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  const archive = () => {
    git("init", "-q");
    git("add", "apps/ai/gate", "apps/ai/meshrouter");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.net",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "fixture",
    );
    return git("rev-parse", "HEAD");
  };
  return {
    gate,
    ai,
    archive,
    run,
    env,
    payload: () => JSON.parse(readFileSync(record, "utf8")),
  };
}

it("fixes release and generated configurations to their own settings files", () => {
  const f = fixture();
  const override = { MESHROUTER_SETTINGS: path.join(f.ai, "settings.json") };
  expect(f.run("release", ["test"], override).stderr).toContain("Unset MESHROUTER_SETTINGS");
  expect(f.run("release", ["live"], { MESHROUTER_SETTINGS: "" }).status).toBe(1);
  expect(f.run("settings", ["generate", "test"], override).status).toBe(0);
  expect(f.run("settings", ["unchanged", "test"]).status).toBe(0);
  writeFileSync(path.join(f.gate, "wrangler.test.jsonc"), "{}");
  expect(f.run("settings", ["unchanged", "test"]).stderr).toContain("generate test");
  expect(f.run("release", ["test"]).status).toBe(0);
  expect(f.payload()).toMatchObject({ name: test.workerName, vars: { GATE_SETTINGS: test } });
  expect(f.run("release", ["live"]).status).toBe(0);
  expect(f.payload()).toMatchObject({ name: live.workerName });
});

it("deploys people and owners, and stops when it is not clear whose a computer is", () => {
  const f = fixture();
  const { allowedEmails, computers, ...rest } = live;
  const me = { id: "me", emails: allowedEmails };
  const owned = computers.map((one) => ({ ...one, owner: "me" }));
  const write = (settings: unknown) =>
    writeFileSync(path.join(f.ai, "settings.json"), JSON.stringify(settings));
  for (const [settings, problem] of [
    [{ ...rest, people: [], computers: owned }, "people must be a list"],
    [{ ...rest, people: [me], computers }, "computers[0].owner is missing"],
    [{ ...rest, people: [{ ...me, id: "you" }], computers: owned }, "computers[0].owner is not"],
    [{ ...rest, people: [me, { ...me, id: "you" }], computers: owned }, "is used twice"],
  ] as const) {
    write(settings);
    const release = f.run("release", ["live"]);
    expect([release.status, release.stderr]).toEqual([1, expect.stringContaining(problem)]);
    expect(f.payload).toThrow();
  }
  const good = { ...rest, people: [me], computers: owned };
  write(good);
  expect(f.run("release", ["live"]).status).toBe(0);
  expect(f.payload()).toMatchObject({ vars: { GATE_SETTINGS: good } });
});

it.each(["SHARED_TUNNEL", "MISSING_TUNNEL"])("blocks deploy on %s", (reason) => {
  const f = fixture();
  expect(f.run("release", ["test"], { [reason]: "1" }).status).toBe(1);
  expect(f.payload).toThrow();
});

it("uses the current configuration and preserves applied migrations on rollback", () => {
  const f = fixture();
  const settingsScript = path.join(f.gate, "scripts/settings.mjs");
  const oldScript = readFileSync(settingsScript, "utf8");
  const revision = f.archive();
  writeFileSync(
    settingsScript,
    oldScript
      .replace("2026-12-01", "2026-12-21")
      .replace(
        'new_sqlite_classes: ["Gate"] }]',
        'new_sqlite_classes: ["Gate"] }, { tag: "v2", new_sqlite_classes: ["Unused"] }]',
      ),
  );
  const result = f.run("release", ["rollback", revision]);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(f.payload()).toMatchObject({
    name: test.workerName,
    compatibility_date: "2026-12-21",
    vars: { GATE_SETTINGS: test },
  });
  expect(f.payload()).not.toHaveProperty("migrations");
  expect(f.payload()).not.toHaveProperty("build");
});

it("stops if the archived code cannot accept today's settings", () => {
  const f = fixture();
  const schema = path.join(f.ai, "meshrouter/scripts/lib/hosting-settings-schema.ts");
  const latest = readFileSync(schema, "utf8");
  writeFileSync(schema, latest.replace('    "voiceSecret",\n', ""));
  const revision = f.archive();
  writeFileSync(schema, latest);
  expect(f.run("release", ["rollback", revision]).stderr).toContain("Fix forward");
  expect(f.payload).toThrow();
});

it("refuses a conflicting Apple build URL", () => {
  const f = fixture();
  expect(
    f.run("settings", ["get", "origin"], { MESHROUTER_GATE_URL: test.origin }).stderr,
  ).toContain("differs from the selected hosting settings");
  expect(f.run("settings", ["get", "origin"], { MESHROUTER_GATE_URL: live.origin }).status).toBe(0);
});

it.skipIf(process.platform === "win32").each([
  ["ops/install-iphone.sh", "check"],
  ["ops/testflight.sh", "check"],
  ["meshrouter/apps/mac/build.sh", "debug"],
  ["meshrouter/apps/mac/release.sh", "--dry-run"],
])("%s stops before the build if the URLs disagree", (file, argument) => {
  const f = fixture();
  const result = spawnSync("bash", [path.join(f.ai, file), argument], {
    env: {
      ...f.env,
      MESHROUTER_SETTINGS: path.join(f.ai, "settings.test.json"),
      MESHROUTER_GATE_URL: live.origin,
    },
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("MESHROUTER_GATE_URL differs");
});
