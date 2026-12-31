#!/usr/bin/env node
// Stands in for `codex app-server`: the plugin requests only, with its state in the temporary
// settings folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

const home = process.env.CODEX_HOME ?? "";
if (
  process.env.HOME === NodeOS.userInfo().homedir ||
  home === "" ||
  !home.startsWith(process.env.HOME)
) {
  console.error("refused: not a temporary home");
  process.exit(99);
}
const readJson = (file, fallback) => {
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};
const behaviour = readJson(NodePath.join(home, "behaviour.json"), {});
const stateFile = NodePath.join(home, "state.json");
const state = readJson(stateFile, { markets: {}, plugins: {} });
const save = () => {
  NodeFS.writeFileSync(stateFile, JSON.stringify(state));
  NodeFS.writeFileSync(
    NodePath.join(home, "config.toml"),
    Object.entries(state.markets)
      .map(([name, market]) =>
        [
          `[marketplaces.${name}]`,
          `source_type = "${market.source.startsWith("/") ? "local" : "git"}"`,
          `source = "${market.source}"`,
          "",
        ].join("\n"),
      )
      .join("\n"),
  );
};
class RequestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const failure = (message) => new RequestError(-32600, message);
const marketFile = (folder) => NodePath.join(folder, ".claude-plugin", "marketplace.json");

const summaries = (name) => {
  const { folder } = state.markets[name];
  return readJson(marketFile(folder), { plugins: [] })
    .plugins.filter(({ source }) => typeof source === "string")
    .map((entry) => {
      const id = `${entry.name}@${name}`;
      const place = NodePath.join(folder, entry.source);
      return {
        id,
        name: entry.name,
        source: { type: "local", path: place },
        installed: id in state.plugins,
        enabled: state.plugins[id]?.enabled ?? false,
        localVersion: state.plugins[id]?.version ?? null,
        authPolicy: "ON_INSTALL",
        installPolicy: behaviour.policy?.[entry.name] ?? "AVAILABLE",
        interface: entry.category
          ? { capabilities: [], category: entry.category, screenshotUrls: [], screenshots: [] }
          : null,
      };
    });
};
const marketplaces = () =>
  Object.entries(state.markets).map(([name, { folder }]) => ({
    name,
    path: marketFile(folder),
    plugins: summaries(name),
  }));
const findPlugin = ({ marketplacePath, pluginName }) => {
  const market = marketplaces().find((one) => one.path === marketplacePath);
  const plugin = market?.plugins.find((one) => one.name === pluginName);
  if (!plugin) throw failure(`plugin \`${pluginName}\` was not found`);
  return plugin;
};

const methods = {
  initialize: () => ({
    userAgent: "fake/0.0.0",
    codexHome: home,
    platformFamily: "unix",
    platformOs: "macos",
  }),
  "plugin/list": () => ({
    marketplaces: marketplaces(),
    featuredPluginIds: behaviour.featured ?? [],
  }),
  "plugin/installed": () => ({ marketplaces: marketplaces() }),
  "plugin/install": (params) => {
    const plugin = findPlugin(params);
    if (behaviour.failInstall) throw failure(behaviour.failInstall);
    const { version } = readJson(
      NodePath.join(plugin.source.path, ".claude-plugin", "plugin.json"),
      {},
    );
    const [name, market] = plugin.id.split("@");
    const place = NodePath.join(home, "plugins", "cache", market, name, version ?? "local");
    NodeFS.cpSync(plugin.source.path, place, { recursive: true });
    state.plugins[plugin.id] = { enabled: true, version };
    save();
    return { authPolicy: "ON_INSTALL", appsNeedingAuth: behaviour.connect ?? [] };
  },
  "plugin/uninstall": ({ pluginId }) => {
    delete state.plugins[pluginId];
    save();
    return {};
  },
  "marketplace/add": ({ source }) => {
    const folder = source.startsWith("/") ? source : behaviour.repositories?.[source];
    const market = folder && readJson(marketFile(folder));
    if (!market) throw failure("marketplace not found");
    state.markets[market.name] = { source, folder };
    save();
    return { marketplaceName: market.name, installedRoot: folder, alreadyAdded: false };
  },
  "marketplace/remove": ({ marketplaceName }) => {
    if (!state.markets[marketplaceName]) throw failure("marketplace not found");
    delete state.markets[marketplaceName];
    save();
    return { marketplaceName };
  },
  "marketplace/upgrade": ({ marketplaceName }) => {
    if (state.markets[marketplaceName]?.source.startsWith("/")) {
      throw failure(`marketplace \`${marketplaceName}\` is not configured as a Git marketplace`);
    }
    return { errors: [], selectedMarketplaces: [marketplaceName], upgradedRoots: [] };
  },
  "config/value/write": ({ keyPath, value }) => {
    const id = /^plugins\."(.+)"\.enabled$/.exec(keyPath)?.[1];
    if (!state.plugins[id]) throw failure("unknown key");
    state.plugins[id].enabled = value;
    save();
    return { filePath: NodePath.join(home, "config.toml"), status: "ok", version: "1" };
  },
};

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  NodeFS.appendFileSync(
    NodePath.join(home, "calls.jsonl"),
    `${JSON.stringify({ method, params })}\n`,
  );
  let answer;
  try {
    const run = behaviour.old && method.startsWith("plugin/") ? undefined : methods[method];
    if (!run) throw new RequestError(-32601, "Method not found");
    answer = { id, result: run(params ?? {}) };
  } catch (error) {
    answer = { id, error: { code: error.code ?? -32603, message: error.message } };
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
});
