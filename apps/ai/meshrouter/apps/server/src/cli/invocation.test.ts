import { OLD_LAUNCHER } from "@meshrouter/contracts/legacyNames";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import packageJson from "../../package.json" with { type: "json" };
import { posixLauncherScript } from "../cloud/pinnedRuntime.ts";
import { ReleasesPublished } from "../cloud/releaseSource.ts";
import {
  resolveHostCliCommand,
  resolveRootCliCommand,
  resolveServerInstallation,
} from "./invocation.ts";

it.layer(NodeServices.layer)("root CLI commands", (it) => {
  const rootCommand = (input: {
    readonly node: string;
    readonly entry: string;
    readonly path?: string;
    readonly env?: Record<string, string>;
    readonly executable?: boolean;
    readonly args?: ReadonlyArray<string>;
    /** False for a build with no downloads, which is one built from source. */
    readonly published?: boolean;
  }) =>
    resolveRootCliCommand("browser setup", input.args).pipe(
      Effect.provideService(HostProcess.ExecutablePath, input.node),
      Effect.provideService(HostProcess.Arguments, [input.node, input.entry]),
      Effect.provideService(HostProcess.IsExecutable, input.executable ?? false),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, { PATH: input.path ?? "", ...input.env }),
      Effect.provideService(ReleasesPublished, input.published ?? true),
    );

  const pathWithMesh = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(path.join(bin, "meshrouter"), "#!/bin/sh\n", { mode: 0o755 });
    return bin;
  });

  it.effect("keeps a user-installed Node reachable when the command runs under sudo", () =>
    Effect.gen(function* () {
      const npx = "/home/tara/.npm/_npx/abc/node_modules/meshrouter/dist/bin.mjs";
      expect(yield* rootCommand({ node: "/usr/bin/node", entry: npx })).toBe(
        "sudo npx meshrouter browser setup",
      );
      expect(
        yield* rootCommand({ node: "/home/tara/.nvm/versions/node/v24/bin/node", entry: npx }),
      ).toBe('sudo env "PATH=$PATH" npx meshrouter browser setup');
      expect(
        yield* rootCommand({
          node: "/home/tara/.local/node/bin/node",
          entry: "/home/tara/.local/lib/node_modules/meshrouter/dist/bin.mjs",
          path: yield* pathWithMesh,
        }),
      ).toBe('sudo env "PATH=$PATH" meshrouter browser setup');
    }),
  );

  it.effect(
    "names a source build by the program and file that run it, never a `meshrouter` on PATH",
    () =>
      Effect.gen(function* () {
        const searchPath = yield* pathWithMesh;
        const entry = "/src/Mesh Router/server/dist/bin.mjs";
        const hint = (program: string, platform: NodeJS.Platform = "linux") =>
          resolveHostCliCommand("pair", ["--base-dir", "/tmp/data"]).pipe(
            Effect.provideService(HostProcess.ExecutablePath, program),
            Effect.provideService(HostProcess.Arguments, [program, entry]),
            Effect.provideService(HostProcess.IsExecutable, false),
            Effect.provideService(HostProcess.Platform, platform),
            Effect.provideService(HostProcess.Environment, { PATH: searchPath }),
            Effect.map(({ command }) => command),
          );

        expect(yield* hint("/home/someone/.nvm/bin/node")).toBe(
          `node '${entry}' pair --base-dir /tmp/data`,
        );
        expect(yield* hint("/opt/Mesh Router/MeshRouter")).toBe(
          `'/opt/Mesh Router/MeshRouter' '${entry}' pair --base-dir /tmp/data`,
        );
        expect(yield* hint("/opt/MeshRouter/MeshRouter", "win32")).toBe(
          `& "/opt/MeshRouter/MeshRouter" "${entry}" pair "--base-dir" "/tmp/data"`,
        );
        // `sudo` keeps PATH for a plain `node`, which it may not otherwise find.
        const node = "/home/someone/.nvm/bin/node";
        expect(yield* rootCommand({ node, entry, path: searchPath, published: false })).toBe(
          `sudo env "PATH=$PATH" node '${entry}' browser setup`,
        );
      }),
  );

  it.effect("names this install's launcher when meshrouter is not on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, ".local bin", "meshrouter");
      yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
      yield* fs.writeFileString(shim, "#!/bin/sh\n", { mode: 0o755 });
      const desktop = {
        node: "/tmp/.mount_MeshRouterabc/meshrouter",
        entry: "/tmp/.mount_MeshRouterabc/resources/app.asar/apps/server/dist/bin.mjs",
        env: { MESHROUTER_CLI_PATH: shim },
      };

      expect(yield* rootCommand(desktop)).toBe(`sudo '${shim}' browser setup`);

      // An unrelated `meshrouter` on PATH, such as an older npm global, is another install's CLI.
      expect(yield* rootCommand({ ...desktop, path: yield* pathWithMesh })).toBe(
        `sudo '${shim}' browser setup`,
      );

      // The link the app installs onto PATH leads to its own launcher, so plain `meshrouter` is right.
      const linked = yield* fs.makeTempDirectoryScoped();
      yield* fs.symlink(shim, path.join(linked, "meshrouter"));
      expect(yield* rootCommand({ ...desktop, path: linked })).toBe(
        'sudo env "PATH=$PATH" meshrouter browser setup',
      );

      expect(
        yield* rootCommand({
          node: "/opt/meshrouter/meshrouter",
          entry: "/opt/meshrouter/meshrouter",
          executable: true,
        }),
      ).toBe("sudo /opt/meshrouter/meshrouter browser setup");

      // A standalone executable started directly (systemd, no launcher) is still this install.
      expect(
        yield* rootCommand({
          node: "/opt/meshrouter/meshrouter",
          entry: "/opt/meshrouter/meshrouter",
          executable: true,
          path: yield* pathWithMesh,
        }),
      ).toBe("sudo /opt/meshrouter/meshrouter browser setup");

      // The POSIX install script execs the versioned runtime instead of symlinking it.
      const runtime = path.join(home, "data/runtime/versions/1.0.0/meshrouter");
      const otherRuntime = path.join(home, "data/runtime/versions/0.9.0/meshrouter");
      const runtimeAlias = path.join(home, ".meshrouter/runtime/versions/1.0.0/meshrouter");
      const installBin = path.join(home, "install-bin");
      yield* fs.makeDirectory(path.dirname(runtime), { recursive: true });
      yield* fs.makeDirectory(path.dirname(otherRuntime), { recursive: true });
      yield* fs.makeDirectory(installBin, { recursive: true });
      yield* fs.writeFileString(runtime, "", { mode: 0o755 });
      yield* fs.writeFileString(otherRuntime, "", { mode: 0o755 });
      yield* fs.symlink(path.join(home, "data"), path.join(home, ".meshrouter"));
      const installLauncher = path.join(installBin, "meshrouter");
      const installed = { node: runtime, entry: runtime, executable: true, path: installBin };
      yield* fs.writeFileString(installLauncher, posixLauncherScript(runtimeAlias), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe('sudo env "PATH=$PATH" meshrouter browser setup');
      const launcherAlias = path.join(home, "launcher-alias");
      yield* fs.makeDirectory(launcherAlias, { recursive: true });
      yield* fs.symlink(installLauncher, path.join(launcherAlias, "meshrouter"));
      expect(yield* rootCommand({ ...installed, path: launcherAlias })).toBe(
        'sudo env "PATH=$PATH" meshrouter browser setup',
      );
      yield* fs.writeFileString(installLauncher, posixLauncherScript(otherRuntime), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe(`sudo ${runtime} browser setup`);
      yield* fs.writeFileString(installLauncher, posixLauncherScript("./meshrouter"), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe(`sudo ${runtime} browser setup`);

      // A global npm launcher runs the downloaded executable; PATH's `meshrouter` is that launcher.
      const prefix = path.join(home, "npm");
      const npmLauncher = path.join(prefix, "lib/node_modules/meshrouter/bin/meshrouter.mjs");
      yield* fs.makeDirectory(path.dirname(npmLauncher), { recursive: true });
      yield* fs.makeDirectory(path.join(prefix, "bin"));
      yield* fs.writeFileString(npmLauncher, "", { mode: 0o755 });
      yield* fs.writeFileString(
        path.join(prefix, "lib/node_modules/meshrouter/package.json"),
        `{"name":"meshrouter","version":"${packageJson.version}"}`,
      );
      yield* fs.symlink(npmLauncher, path.join(prefix, "bin/meshrouter"));
      expect(
        yield* rootCommand({
          node: "/home/tara/.meshrouter/runtime/versions/1.0.0/meshrouter",
          entry: "/home/tara/.meshrouter/runtime/versions/1.0.0/meshrouter",
          executable: true,
          path: path.join(prefix, "bin"),
          env: { MESHROUTER_NPM_LAUNCHER_PATH: npmLauncher },
        }),
      ).toBe('sudo env "PATH=$PATH" meshrouter browser setup');

      expect(
        yield* rootCommand({ ...desktop, env: { MESHROUTER_CLI_PATH: path.join(home, "gone") } }),
      ).toBe('sudo env "PATH=$PATH" meshrouter browser setup');
    }),
  );
});

it.layer(NodeServices.layer)("manual server installation ownership", (it) => {
  it.effect("recognizes runner caches for script packages and the npm launcher", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const executable = path.join(root, ".meshrouter/runtime/versions/1.0.0/meshrouter");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.writeFileString(executable, "");
      for (const [relative, kind] of [
        ["npm/_npx/hash/node_modules/meshrouter/dist/bin.mjs", "npx"],
        ["npm/_npx/hash/node_modules/meshrouter/bin/meshrouter.mjs", "npx"],
        ["pnpm/dlx/hash/node_modules/meshrouter/dist/bin.mjs", "pnpm-dlx"],
        [".bun/install/cache/meshrouter/dist/bin.mjs", "bunx"],
      ] as const) {
        const entry = path.join(root, relative);
        yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
        yield* fs.writeFileString(entry, "");
        yield* fs.writeFileString(
          path.join(path.dirname(entry), "../package.json"),
          `{"name":"meshrouter","version":"${packageJson.version}","bin":{"meshrouter":"./bin/meshrouter.mjs"}}`,
        );
        const launchedBy = entry.endsWith("meshrouter.mjs");
        const installation = yield* resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.Arguments, [launchedBy ? executable : "node", entry]),
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, launchedBy),
          Effect.provideService(
            HostProcess.Environment,
            launchedBy ? { MESHROUTER_NPM_LAUNCHER_PATH: entry } : {},
          ),
        );
        expect(installation).toEqual({ kind });
      }
    }),
  );

  it.effect("requires the npm prefix's bin to point to the running package", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const prefix = path.join(root, "bunx-tools");
      const packageRoot = path.join(prefix, "lib/node_modules/meshrouter");
      const entry = path.join(packageRoot, "dist/bin.mjs");
      const globalBin = path.join(prefix, "bin/meshrouter");
      yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
      yield* fs.makeDirectory(path.dirname(globalBin), { recursive: true });
      yield* fs.writeFileString(entry, "");
      yield* fs.writeFileString(
        path.join(packageRoot, "package.json"),
        '{"name":"meshrouter","version":"0.0.45","bin":{"meshrouter":"./dist/bin.mjs"}}',
      );
      const resolve = resolveServerInstallation.pipe(
        Effect.provideService(HostProcess.Arguments, ["node", entry]),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provideService(HostProcess.Platform, "linux"),
      );
      expect(yield* resolve).toBeNull();
      yield* fs.symlink(entry, globalBin);
      expect(yield* resolve).toEqual({ kind: "npm-global", prefix });
      yield* fs.remove(globalBin);
      yield* fs.writeFileString(globalBin, "an unrelated meshrouter command");
      expect(yield* resolve).toBeNull();
      expect(yield* resolve.pipe(Effect.provideService(HostProcess.Platform, "win32"))).toBeNull();
    }),
  );

  it.effect("names the launcher that started a downloaded runtime", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      // The install script's launcher names ~/.meshrouter, which here links to a home elsewhere.
      const executable = path.join(root, "data/meshrouter/runtime/versions/1.0.0/meshrouter");
      const launcher = path.join(root, "bin/meshrouter");
      const copy = path.join(root, "bin/mesh-copy");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.writeFileString(copy, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/meshrouter"), path.join(root, ".meshrouter"));
      yield* fs.symlink(path.join(root, ".meshrouter/runtime/versions/1.0.0/meshrouter"), launcher);
      // Earlier PATH entries hold a directory and a non-executable file named meshrouter.
      yield* fs.makeDirectory(path.join(root, "shadow-dir/meshrouter"), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "shadow-file"));
      yield* fs.writeFileString(path.join(root, "shadow-file/meshrouter"), "");
      const resolve = (invokedAs: string, PATH = "shadow-dir:shadow-file:bin") =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );
      const baseDir = path.join(root, ".meshrouter");

      expect(yield* resolve("meshrouter")).toEqual({ kind: OLD_LAUNCHER, launcher, baseDir });
      expect(yield* resolve(launcher)).toEqual({ kind: OLD_LAUNCHER, launcher, baseDir });
      expect(yield* resolve(executable)).toBeNull();
      expect(yield* resolve(copy)).toBeNull();

      // The script launcher execs the runtime by absolute path, so argv0 names the runtime.
      yield* fs.remove(launcher);
      yield* fs.writeFileString(
        launcher,
        posixLauncherScript(path.join(root, ".meshrouter/runtime/versions/1.0.0/meshrouter")),
        { mode: 0o755 },
      );
      expect(yield* resolve(executable, path.join(root, "bin"))).toEqual({
        kind: OLD_LAUNCHER,
        launcher,
        baseDir,
      });
    }),
  );

  it.effect("follows an alias that links to the launcher symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const baseDir = path.join(root, ".meshrouter");
      const executable = path.join(root, "data/meshrouter/runtime/versions/1.0.0/meshrouter");
      const launcher = path.join(root, "real/bin/meshrouter");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "alias"));
      yield* fs.makeDirectory(path.join(root, "loop"));
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/meshrouter"), baseDir);
      // `..` in a relative target counts from the link's real directory, not the one PATH named.
      yield* fs.symlink("../../.meshrouter/runtime/versions/1.0.0/meshrouter", launcher);
      yield* fs.symlink(path.dirname(launcher), path.join(root, "bin"));
      yield* fs.symlink("../bin/meshrouter", path.join(root, "alias/meshrouter"));
      yield* fs.symlink("b", path.join(root, "loop/a"));
      yield* fs.symlink("a", path.join(root, "loop/b"));
      const resolve = (invokedAs: string) =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH: "alias" }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );

      expect(yield* resolve("meshrouter")).toEqual({ kind: OLD_LAUNCHER, launcher, baseDir });
      expect(yield* resolve(path.join(root, "loop/a"))).toBeNull();
    }),
  );
});
