import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { marketplaceSource } from "./changes.ts";
import { makeTestHome, withTestHome, writeFiles } from "./pluginsTestHome.ts";

it.effect("takes the addresses agents take, and a folder with a marketplace in it", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const home = yield* makeTestHome();
    yield* writeFiles(home.home, {
      "tools/.agents/plugins/marketplace.json": { name: "example-tools", plugins: [] },
    });
    const read = (source: string) => marketplaceSource(source).pipe(withTestHome(home));
    const same = (source: string) => ({ claudeAgent: source, codex: source });
    assert.deepStrictEqual(yield* read(" example/tools "), same("example/tools"));
    assert.deepStrictEqual(yield* read("example/tools@next"), {
      claudeAgent: "example/tools@next",
      codex: "example/tools#next",
    });
    for (const source of [
      "https://example.com/tools.git",
      "https://example.com/tools.git#next",
      "ssh://git@example.com/tools.git",
      "git@example.com:owner/tools.git",
    ]) {
      assert.deepStrictEqual(yield* read(source), same(source));
    }
    assert.deepStrictEqual(yield* read(home.market), same(home.market));
    assert.deepStrictEqual(yield* read("~/tools"), same(path.join(home.home, "tools")));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([
  "--upload-pack=touch",
  "-example/tools",
  "http://example.com/tools.git",
  "file:///srv/tools",
  "https://me:made-up@example.com/tools.git",
  "https://made-up@example.com/tools.git",
  "ssh://me:made-up@example.com/tools.git",
  "ssh://-oProxyCommand=touch/tools",
  "git@-oProxyCommand=touch:tools",
  "ext::sh -c touch",
  "example",
  "example/tools --scope project",
  "/nowhere/at/all",
  "~",
])("refuses %s", (source) =>
  Effect.gen(function* () {
    const error = yield* marketplaceSource(source).pipe(
      withTestHome(yield* makeTestHome()),
      Effect.flip,
    );
    assert.strictEqual(error.reason, "invalid");
    assert.notInclude(error.message, "made-up");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
