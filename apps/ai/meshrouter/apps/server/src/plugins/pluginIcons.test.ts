import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as McpServerIcons from "../mcp/McpServerIcons.ts";
import { mergeLibraries, type PluginEntry } from "./library.ts";
import { makePluginIcons } from "./pluginIcons.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

/** Where GitHub sends somebody who asks for an owner's picture. */
const pictures: Readonly<Record<string, string>> = {
  "/example.png": "https://avatars.githubusercontent.com/u/42?v=4&s=64",
  "/elsewhere.png": "https://pictures.example.com/u/42",
};

const makeIcons = Effect.fnUntraced(function* (
  iconFor: (url: string) => Effect.Effect<string | undefined> = () => Effect.undefined,
  body: Uint8Array<ArrayBuffer> = PNG,
) {
  const asked: Array<string> = [];
  const icons = yield* makePluginIcons(yield* Effect.scope).pipe(
    Effect.provideService(
      McpServerIcons.McpServerIcons,
      McpServerIcons.McpServerIcons.of({
        iconFor: (url) =>
          Effect.suspend(() => {
            asked.push(url);
            return iconFor(url);
          }),
      }),
    ),
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request, url) => {
        asked.push(url.href);
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            url.hostname === "github.com"
              ? new Response(null, {
                  status: 302,
                  headers: { location: pictures[url.pathname] ?? "https://github.com/404" },
                })
              : new Response(body, { headers: { "content-type": "image/png" } }),
          ),
        );
      }),
    ),
  );
  return { icons, asked };
});

const wanted = (...entries: ReadonlyArray<Partial<PluginEntry> & { readonly name: string }>) =>
  mergeLibraries({
    codex: {
      readAt: 0,
      homes: [],
      marketplaces: [],
      featured: [],
      entries: entries.map((entry) => ({
        pluginId: `${entry.name}@example-tools`,
        marketplace: "example-tools",
        folder: "",
        location: { type: "agent" as const },
        ...entry,
      })),
    },
  }).rows.map((row) => ({ id: row.item.name, row }));

it.effect("shows a site's own picture, else its repository owner's, never the agent makers'", () =>
  Effect.gen(function* () {
    const { icons, asked } = yield* makeIcons((url) =>
      Effect.succeed(url.includes("notes") ? "data:image/png;base64,site" : undefined),
    );
    const result = yield* icons.icons(
      wanted(
        { name: "site", homepage: "https://notes.example.com/about?from=here" },
        {
          name: "owner",
          homepage: "https://github.com/example/tools",
          repository: "https://github.com/Example/tools",
        },
        {
          name: "maker",
          homepage: "https://claude.com/x",
          repository: "https://github.com/anthropics/x",
        },
        { name: "elsewhere", repository: "https://github.com/elsewhere/tools" },
        { name: "nothing" },
      ),
    );
    assert.deepStrictEqual(result.icons, {
      site: "data:image/png;base64,site",
      owner: "data:image/png;base64,iVBORw==",
    });
    assert.sameMembers(asked, [
      "https://notes.example.com/",
      "https://github.com/example.png?size=64",
      "https://avatars.githubusercontent.com/u/42?v=4&s=64",
      "https://github.com/elsewhere.png?size=64",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("reads a logo file only from inside the plugin", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { icons } = yield* makeIcons();
    const root = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(path.join(root, "plugin"));
    yield* fs.writeFile(path.join(root, "plugin", "logo.png"), PNG);
    yield* fs.writeFile(path.join(root, "outside.png"), PNG);
    yield* fs.writeFile(path.join(root, "plugin", "large.png"), new Uint8Array(25 * 1024));
    const location = { type: "folder" as const, root, path: "plugin" };
    const logo = (name: string, file: string) => ({ name, location, logo: path.join(root, file) });
    const result = yield* icons.icons(
      wanted(
        logo("inside", "plugin/logo.png"),
        logo("outside", "outside.png"),
        logo("large", "plugin/large.png"),
        logo("text", "plugin/logo.txt"),
      ),
    );
    assert.deepStrictEqual(result.icons, { inside: "data:image/png;base64,iVBORw==" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("drops a picture that is too big", () =>
  Effect.gen(function* () {
    const { icons } = yield* makeIcons(undefined, new Uint8Array(25 * 1024));
    const result = yield* icons.icons(
      wanted({ name: "owner", repository: "https://github.com/example/tools" }),
    );
    assert.deepStrictEqual(result.icons, {});
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("answers after four seconds and has the slow ones ready next time", () =>
  Effect.gen(function* () {
    const slow = yield* Deferred.make<string>();
    const { icons, asked } = yield* makeIcons((url) =>
      url.includes("slow") ? Deferred.await(slow) : Effect.succeed("data:fast"),
    );
    const ask = icons.icons([
      { id: "slow", address: "https://slow.example.com/mcp" },
      { id: "fast", address: "https://fast.example.com/mcp" },
    ]);
    const first = yield* ask.pipe(Effect.forkChild);
    yield* TestClock.adjust("4 seconds");
    assert.deepStrictEqual((yield* Fiber.join(first)).icons, { fast: "data:fast" });
    yield* Deferred.succeed(slow, "data:slow");
    assert.deepStrictEqual((yield* ask).icons, { slow: "data:slow", fast: "data:fast" });
    assert.strictEqual(asked.length, 2);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
