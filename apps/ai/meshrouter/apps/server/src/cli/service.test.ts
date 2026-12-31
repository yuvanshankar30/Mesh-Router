import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as NetService from "@meshrouter/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestConsole from "effect/testing/TestConsole";
import * as Command from "effect/cli/Command";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { ReleasesPublished } from "../cloud/releaseSource.ts";
import { resolveHostCliCommand } from "./invocation.ts";
import { serviceCommand } from "./service.ts";

const status = {
  supported: true,
  installed: true,
  current: true,
  unitPath: "/home/me/.config/systemd/user/meshrouter.service",
  logPath: "/home/me/.meshrouter/userdata/logs/boot-service.log",
} as const;

// A mirror says where releases come from, never whether they may be used.
const MIRROR = { MESHROUTER_RELEASE_BASE_URL: "https://releases.example.test" };

const newerServiceStatus = { ...status, current: false, installedVersion: "999.0.0" };

function makeTestService(serviceStatus: BootService.BootServiceStatus) {
  const installOptions: Array<Parameters<BootService.BootService["Service"]["install"]>[0]> = [];
  const uninstalls: Array<true> = [];
  const service = BootService.BootService.of({
    status: Effect.succeed(serviceStatus),
    withStopped: (operation) => operation,
    restart: Effect.succeed(serviceStatus.installed ? "restarted" : "skipped"),
    install: (options) =>
      Effect.sync(() => {
        installOptions.push(options);
        return {
          program: ["/test/meshrouter/runtime/versions/1.0.0/meshrouter", "__service-launcher"],
          baseDir: "/test/meshrouter",
          unitPath: serviceStatus.unitPath,
          logPath: serviceStatus.logPath,
        };
      }),
    uninstall: Effect.sync(() => {
      uninstalls.push(true);
      return serviceStatus.installed;
    }),
  });
  return { service, installOptions, uninstalls };
}

const layerTest = Layer.mergeAll(
  NodeServices.layer,
  NetService.layer,
  FetchHttpClient.layer,
  Layer.succeed(ReleasesPublished, true),
);

it.layer(layerTest)("service commands", (it) => {
  it.effect.each(
    (["install", "update"] as const).flatMap((command) => [
      {
        command,
        label: "a downgrade",
        status: newerServiceStatus,
        error: {
          _tag: "BootServiceDowngradeRefusedError",
          installedVersion: "999.0.0",
          targetVersion: packageJson.version,
        },
      },
      // This home's newer state must not ask for --allow-downgrade first.
      {
        command,
        label: "another home's service",
        status: { ...newerServiceStatus, otherBaseDir: "/srv/meshrouter" },
        error: { _tag: "BootServiceOtherBaseDirError", installedBaseDir: "/srv/meshrouter" },
      },
    ]),
  )(
    "$command refuses $label before changing the service",
    ({ command, status: serviceStatus, error: expected }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-service-cli-test-" });
        const { service, installOptions } = makeTestService(serviceStatus);

        const error = yield* Command.runWith(serviceCommand, { version: packageJson.version })([
          command,
          "--base-dir",
          baseDir,
        ]).pipe(
          Effect.provideService(BootService.BootService, service),
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: MIRROR }))),
          Effect.flip,
        );

        expect(error).toMatchObject(expected);
        expect(installOptions).toEqual([]);
      }),
  );

  it.effect.each(["install", "update"] as const)(
    "%s changes nothing without a release source, so the upstream project never replaces this server",
    (command) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-service-cli-test-" });
        const { service, installOptions } = makeTestService({
          ...status,
          installed: false,
          current: false,
        });
        const error = yield* Command.runWith(serviceCommand, { version: packageJson.version })([
          command,
          "--base-dir",
          baseDir,
        ]).pipe(
          Effect.provideService(BootService.BootService, service),
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: MIRROR }))),
          Effect.provideService(ReleasesPublished, false),
          Effect.flip,
        );
        expect(error).toMatchObject({ _tag: "NoReleaseSourceError" });
        expect(String(error)).toMatch(
          /run .*meshrouter\.(sh|ps1) install in your MeshRouter folder\./,
        );
        expect(installOptions).toEqual([]);
        expect(yield* fs.exists(`${baseDir}/service.env`)).toBe(false);
      }),
  );

  it.effect.each([
    { label: "a new service", installed: false, env: "", expected: "MESHROUTER_LAN=false\n" },
    // Services installed before MESHROUTER_LAN existed keep listening on the local network.
    { label: "an older service", installed: true, env: "", expected: "" },
    {
      label: "a set host",
      installed: false,
      env: "MESHROUTER_HOST=::\n",
      expected: "MESHROUTER_HOST=::\n",
    },
  ])("install keeps $label off the local network only when it is new", (input) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-service-cli-test-" });
      yield* fs.writeFileString(`${baseDir}/service.env`, input.env);
      const { service } = makeTestService({
        ...status,
        installed: input.installed,
        current: false,
      });

      const [lines, up] = yield* Command.runWith(serviceCommand, { version: packageJson.version })([
        "install",
        "--base-dir",
        baseDir,
      ]).pipe(
        Effect.andThen(
          Effect.all([TestConsole.logLines, resolveHostCliCommand("up", ["--base-dir", baseDir])]),
        ),
        Effect.provideService(BootService.BootService, service),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: MIRROR })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );
      expect(yield* fs.readFileString(`${baseDir}/service.env`)).toBe(input.expected);
      expect(lines.map(String).filter((line) => line.includes("other devices"))).toEqual(
        input.installed ? [] : [`Run \`${up.command}\` to choose how your other devices reach it.`],
      );
    }),
  );

  it.effect.each([
    { label: "this home's service", otherHome: false, removed: [true] },
    { label: "another home's service", otherHome: true, removed: [] },
  ])("uninstall removes only $label", (input) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-service-cli-test-" });
      const { service, uninstalls } = makeTestService({
        ...status,
        installedBaseDir: input.otherHome ? "/home/me/.meshrouter" : baseDir,
        ...(input.otherHome ? { otherBaseDir: "/home/me/.meshrouter" } : {}),
      });

      const output = yield* Command.runWith(serviceCommand, { version: packageJson.version })([
        "uninstall",
        "--base-dir",
        baseDir,
      ]).pipe(
        Effect.andThen(TestConsole.logLines),
        Effect.map((lines) => lines.join("\n")),
        Effect.provideService(BootService.BootService, service),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: MIRROR })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );
      expect(uninstalls).toEqual(input.removed);
      expect(output).toContain(input.otherHome ? "--base-dir '/home/me/.meshrouter'" : "Removed");
    }),
  );
});
