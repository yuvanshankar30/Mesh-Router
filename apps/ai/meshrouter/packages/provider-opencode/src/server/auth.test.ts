import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as PtyAdapter from "@meshrouter/shared/PtyAdapter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { makeOpenCodeSignIn } from "./auth.ts";

const instanceId = ProviderInstanceId.make("opencode_work");
const account = "/state/provider-accounts/opencode/3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const environment = { XDG_DATA_HOME: `${account}/data`, XDG_STATE_HOME: `${account}/state` };

/** Signs in with one method through a stand-in terminal whose program succeeds at once. */
const signIn = Effect.fnUntraced(function* (
  generation: "v1" | "v2",
  methodId: string,
  noSignInAfter = false,
) {
  const spawns: Array<PtyAdapter.PtySpawnInput> = [];
  const serviceRuns: Array<ReadonlyArray<string>> = [];
  let changed = 0;
  const controller = yield* makeOpenCodeSignIn({
    instanceId,
    binaryPath: "opencode",
    environment,
    home: "/home/me",
    cwd: "/work",
    enabled: true,
    generation: Effect.succeed(generation),
    run: (args) => Effect.sync(() => void serviceRuns.push(args)),
    onChanged: Effect.sync(() => void (changed += 1)),
    hasNoSignIn: Effect.succeed(noSignInAfter),
  }).pipe(
    Effect.provideService(PtyAdapter.PtyAdapter, {
      spawn: (input) =>
        Effect.sync(() => {
          spawns.push(input);
          return {
            pid: 1,
            write: () => {},
            resize: () => {},
            kill: () => {},
            onData: () => () => {},
            onExit: (callback) => {
              callback({ exitCode: 0, signal: null });
              return () => {};
            },
          };
        }),
    }),
  );
  assert.ok(controller);
  yield* controller.start("owner", Effect.void, methodId);
  const ended = yield* controller.subscribe("owner").pipe(
    Stream.filter((state) => state.phase === "succeeded" || state.phase === "idle"),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
  );
  return { controller, ended: ended.phase, spawn: spawns[0]!, serviceRuns, changed };
});

const layer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

it.layer(layer)("OpenCode sign-in", (it) => {
  it.effect("names the provider the way each OpenCode version takes it", () =>
    Effect.gen(function* () {
      const v1 = yield* signIn("v1", "github-copilot");
      assert.deepStrictEqual(v1.spawn.args, ["auth", "login", "--provider", "github-copilot"]);
      assert.deepStrictEqual(v1.serviceRuns, []);
      const v2 = yield* signIn("v2", "openai");
      assert.deepStrictEqual(v2.spawn.args, ["auth", "login", "openai"]);
      assert.deepStrictEqual(v2.serviceRuns, [["service", "stop"]]);
      for (const [method, args] of [
        ["opencode", ["auth", "login", "--provider", "opencode"]],
        ["anthropic", ["auth", "login", "--provider", "anthropic"]],
        ["other", ["auth", "login"]],
        ["remove", ["auth", "logout"]],
      ] as const) {
        assert.deepStrictEqual((yield* signIn("v1", method)).spawn.args, [...args]);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("reports a sign-in only where one is there afterwards", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* signIn("v1", "openai")).ended, "succeeded");
      // Removing one is no sign-in, even while others stay.
      assert.strictEqual((yield* signIn("v1", "remove")).ended, "idle");
      // The program can exit 0 without having saved anything.
      assert.strictEqual((yield* signIn("v1", "openai", true)).ended, "idle");
    }).pipe(Effect.scoped),
  );

  it.effect("signs in with the account's own data folder, which names the login", () =>
    Effect.gen(function* () {
      const { controller, spawn, changed } = yield* signIn("v1", "openai");
      assert.strictEqual(spawn.env.XDG_DATA_HOME, `${account}/data`);
      assert.strictEqual(spawn.env.XDG_STATE_HOME, `${account}/state`);
      assert.strictEqual(spawn.cwd, "/work");
      assert.strictEqual(controller.credentialBinding?.key, `opencode:${account}/data`);
      assert.strictEqual(changed, 1);
    }).pipe(Effect.scoped),
  );
});
