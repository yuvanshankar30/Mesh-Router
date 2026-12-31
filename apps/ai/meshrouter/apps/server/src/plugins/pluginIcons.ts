/** Pictures for library rows, as small data URLs: no client loads an address a publisher names. */
import type { PluginsIcons } from "@meshrouter/contracts/plugins";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import * as McpServerIcons from "../mcp/McpServerIcons.ts";
import { cappedFetch } from "./cappedFetch.ts";
import type { LibraryRow, PluginEntry } from "./library.ts";
import { isInside } from "./pluginFiles.ts";
import { layerPublicHttp } from "./publicHttp.ts";

const MAX_ICON_BYTES = 24 * 1024;
const AT_ONCE = 6;
const ANSWER_AFTER = "4 seconds";
const FOUND_MS = 6 * 60 * 60_000;
const MISSING_MS = 10 * 60_000;
const KEPT = 600;

// Pictures that would make somebody's plugin look like the agent makers' own.
const NOT_SHOWN_OWNERS = new Set(["anthropics", "openai"]);
const NOT_SHOWN_SITES =
  /(?:^|\.)(?:github\.com|github\.io|anthropic\.com|claude\.com|claude\.ai|openai\.com|chatgpt\.com)$/i;

const LOGO_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

/** What the pictures are fetched with: publishers choose these addresses. */
export const layerIconFetches = McpServerIcons.layer.pipe(Layer.provideMerge(layerPublicHttp));

export const makePluginIcons = Effect.fn("Plugins.makeIcons")(function* (scope: Scope.Scope) {
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverIcons = yield* McpServerIcons.McpServerIcons;
  const turns = yield* Semaphore.make(AT_ONCE);
  /** By where the picture comes from, oldest first. */
  const kept = new Map<string, { readonly at: number; readonly icon: string | undefined }>();
  const running = new Map<string, Fiber.Fiber<string | undefined>>();

  const logo = Effect.fnUntraced(function* (entry: PluginEntry, file: string) {
    if (entry.location.type !== "folder") return undefined;
    const type = LOGO_TYPES[path.extname(file).toLowerCase()];
    const folder = yield* fs.realPath(path.join(entry.location.root, entry.location.path));
    const real = yield* fs.realPath(path.resolve(folder, file));
    const { size } = yield* fs.stat(real);
    if (type === undefined || !isInside(path, folder, real) || Number(size) > MAX_ICON_BYTES) {
      return undefined;
    }
    return `data:${type};base64,${Base64.encode(yield* fs.readFile(real))}`;
  });

  const ownerPicture = Effect.fnUntraced(function* (owner: string) {
    const get = (url: string) =>
      cappedFetch({ url, accept: "image/*", limit: MAX_ICON_BYTES, timeout: ANSWER_AFTER }).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );
    // Asked for by name, the picture host answers GitHub's own mark for every organization.
    const asked = yield* get(`https://github.com/${encodeURIComponent(owner)}.png?size=64`);
    const picture = asked.headers.location ?? "";
    if (!/^https:\/\/avatars\.githubusercontent\.com\/u\/\d+(?:\?|$)/.test(picture))
      return undefined;
    const { status, headers, bytes } = yield* get(picture);
    const type = (headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    return status === 200 &&
      /^image\/[\w.+-]+$/.test(type) &&
      bytes !== undefined &&
      bytes.length > 0
      ? `data:${type};base64,${Base64.encode(bytes)}`
      : undefined;
  });

  /** Where a row's picture comes from, the best one first. */
  const sources = ({ item, entries }: LibraryRow) => {
    const all = [entries.codex, entries.claudeAgent].flatMap((entry) => entry ?? []);
    const found: Array<{ key: string; look: Effect.Effect<string | undefined> }> = [];
    for (const entry of all) {
      if (entry.logo === undefined) continue;
      found.push({
        key: `logo\n${entry.pluginId}\n${entry.logo}`,
        look: logo(entry, entry.logo).pipe(Effect.orElseSucceed(() => undefined)),
      });
    }
    const homepage = all.flatMap((entry) => entry.homepage ?? [])[0];
    const site = homepage === undefined ? undefined : new URL(homepage);
    if (site !== undefined && !NOT_SHOWN_SITES.test(site.hostname)) {
      found.push({ key: `site\n${site.origin}`, look: serverIcons.iconFor(`${site.origin}/`) });
    }
    const owner = /^([\w-]+)\/[\w.-]+$/.exec(item.repository ?? "")?.[1]?.toLowerCase();
    if (owner !== undefined && !NOT_SHOWN_OWNERS.has(owner)) {
      found.push({
        key: `owner\n${owner}`,
        look: ownerPicture(owner).pipe(Effect.orElseSucceed(() => undefined)),
      });
    }
    return found;
  };

  const lookUp = Effect.fnUntraced(function* (
    key: string,
    look: Effect.Effect<string | undefined>,
  ) {
    const before = kept.get(key);
    const now = yield* Clock.currentTimeMillis;
    if (
      before !== undefined &&
      now - before.at < (before.icon === undefined ? MISSING_MS : FOUND_MS)
    ) {
      return before.icon;
    }
    const working = running.get(key);
    if (working !== undefined) return yield* Fiber.join(working);
    // In the service's scope: a slow picture is ready the next time somebody asks.
    const fiber = yield* turns
      .withPermits(1)(look)
      .pipe(
        Effect.tap((icon) =>
          Effect.sync(() => {
            kept.delete(key);
            kept.set(key, { at: now, icon });
            for (const oldest of kept.keys()) {
              if (kept.size <= KEPT) break;
              kept.delete(oldest);
            }
          }),
        ),
        Effect.ensuring(Effect.sync(() => running.delete(key))),
        Effect.forkIn(scope),
      );
    if (fiber.pollUnsafe() === undefined) running.set(key, fiber);
    return yield* Fiber.join(fiber);
  });

  /** What is there after four seconds, for each wanted row or server address. */
  const icons = Effect.fn("Plugins.icons")(function* (
    wanted: ReadonlyArray<{
      readonly id: string;
      readonly row?: LibraryRow | undefined;
      readonly address?: string | undefined;
    }>,
  ) {
    const found: Record<string, string> = {};
    yield* Effect.forEach(
      wanted,
      Effect.fnUntraced(function* ({ id, row, address }) {
        const from =
          address === undefined
            ? row === undefined
              ? []
              : sources(row)
            : [{ key: `server\n${address}`, look: serverIcons.iconFor(address) }];
        for (const { key, look } of from) {
          const icon = yield* lookUp(key, look);
          if (icon === undefined) continue;
          found[id] = icon;
          return;
        }
      }),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.timeoutOption(ANSWER_AFTER));
    return { icons: { ...found } } satisfies PluginsIcons;
  });

  return {
    icons,
    release: Effect.sync(() => kept.clear()),
  };
});
