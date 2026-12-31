import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  PluginItem,
  PluginsChange,
  PluginsError,
  PluginsIconsInput,
  PluginsOverview,
  PLUGINS_PAGE_SIZE,
} from "./plugins.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

const decodeItem = Schema.decodeUnknownSync(PluginItem);
const decodeOverview = Schema.decodeUnknownSync(PluginsOverview);
const decodeError = Schema.decodeSync(PluginsError);
const encodeError = Schema.encodeSync(PluginsError);
const isIconsInput = Schema.is(PluginsIconsInput);
const isChange = Schema.is(PluginsChange);

const item = {
  id: "plugin:example-notes@example-tools",
  kind: "plugin",
  name: "Example Notes",
  agents: ["claudeAgent"],
};

describe("the Plugins page's messages", () => {
  it("has a request for each of its methods", () => {
    const methods = Object.values(WS_METHODS).filter((method) => method.startsWith("plugins."));
    assert.strictEqual(methods.length, 11);
    for (const method of methods) assert.isTrue(WsRpcGroup.requests.has(method));
  });

  it("drops a part and a section this client doesn't know, and keeps the rest", () => {
    const decoded = decodeItem({ ...item, parts: ["mcp", "themes"] });
    assert.deepStrictEqual(decoded.parts, ["mcp"]);
    const page = decodeOverview({
      sections: [
        { id: "popular", items: [item], total: 1 },
        { id: "later", items: [], total: 0 },
      ],
      categories: [],
      marketplaces: [],
      total: 1,
      sources: [],
    });
    assert.deepStrictEqual(
      page.sections.map(({ id }) => id),
      ["popular"],
    );
  });

  it("refuses a change without an account and more icons than a page has", () => {
    assert.isTrue(isChange({ type: "install", id: item.id, targets: ["claudeAgent"] }));
    assert.isFalse(isChange({ type: "install", id: item.id, targets: [] }));
    assert.isFalse(isChange({ type: "run", id: item.id, targets: ["claudeAgent"] }));
    const ids = (count: number) => ({ ids: Array.from({ length: count }, () => item.id) });
    assert.isTrue(isIconsInput(ids(PLUGINS_PAGE_SIZE)));
    assert.isFalse(isIconsInput(ids(PLUGINS_PAGE_SIZE + 1)));
  });

  it("sends an error whole", () => {
    const error = new PluginsError({ reason: "changed", message: "Look again." });
    const encoded = encodeError(error);
    assert.deepInclude(decodeError(encoded), {
      reason: "changed",
      message: "Look again.",
    });
  });
});
