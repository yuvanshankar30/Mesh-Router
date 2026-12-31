#!/usr/bin/env node
// Stands in for `claude plugin …`: keeps its state in the temporary settings folder, notes every
// call, and never starts anything of a plugin.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const config = process.env.CLAUDE_CONFIG_DIR ?? "";
if (
  process.env.HOME === NodeOS.userInfo().homedir ||
  config === "" ||
  !config.startsWith(process.env.HOME)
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
const behaviour = readJson(NodePath.join(config, "behaviour.json"), {});
const stateFile = NodePath.join(config, "state.json");
const state = readJson(stateFile, { markets: {}, plugins: {}, saved: {} });
const save = () => NodeFS.writeFileSync(stateFile, JSON.stringify(state));

const [group, ...args] = process.argv.slice(2);
const stdin = args.includes("--values-stdin") ? NodeFS.readFileSync(0, "utf8") : undefined;
NodeFS.appendFileSync(
  NodePath.join(config, "calls.jsonl"),
  `${JSON.stringify({ args, cwd: process.cwd(), ...(stdin === undefined ? {} : { stdin }) })}\n`,
);
if (group !== "plugin" || behaviour.old) {
  console.error("error: unknown command 'plugin'");
  process.exit(1);
}
const pretty = (value) => console.log(JSON.stringify(value, null, 2));
const done = (value) => {
  save();
  console.log("Working…");
  console.log(JSON.stringify({ outcome: "ok", ...value }));
};
const fail = (message, more = {}) => {
  console.log(JSON.stringify({ outcome: "failed", message, ...more }));
  process.exit(1);
};
if (behaviour.offline) fail("Could not resolve host: example.com");
if (behaviour.wait) {
  // Goes on once the test lets it.
  NodeFS.writeFileSync(NodePath.join(config, "waiting"), "");
  const gate = NodePath.join(config, "go");
  await new Promise((resolve) => {
    if (NodeFS.existsSync(gate)) return resolve();
    const watcher = NodeFS.watch(config, () => {
      if (!NodeFS.existsSync(gate)) return;
      watcher.close();
      resolve();
    });
  });
}

const words = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--scope");
const marketFile = (folder) =>
  readJson(NodePath.join(folder, ".claude-plugin", "marketplace.json"));
const findPlugin = (id) => {
  const [name, market] = id.split("@");
  const folder = state.markets[market]?.folder;
  const entry = folder && marketFile(folder)?.plugins.find((plugin) => plugin.name === name);
  if (!entry) return undefined;
  const place = NodePath.join(folder, entry.source);
  return { place, manifest: readJson(NodePath.join(place, ".claude-plugin", "plugin.json"), {}) };
};
/** Copies the plugin and those it needs, as the real one does. Returns how many came along. */
const installCopy = (id, found) => {
  const [name, market] = id.split("@");
  const version = found.manifest.version ?? "unknown";
  const place = NodePath.join(config, "plugins", "cache", market, name, version);
  // Another folder, for a source that changes at the last moment.
  NodeFS.cpSync(behaviour.instead?.[id] ?? found.place, place, { recursive: true });
  state.plugins[id] = { enabled: true, version, place };
  let more = 0;
  for (const needed of [...(found.manifest.dependencies ?? []), ...(behaviour.brings ?? [])]) {
    const other = needed.includes("@") ? needed : `${needed}@${market}`;
    if (state.plugins[other] || !findPlugin(other)) continue;
    more += 1 + installCopy(other, findPlugin(other));
  }
  return more;
};
const unconfigured = (id) =>
  Object.keys(findPlugin(id)?.manifest.userConfig ?? {}).filter(
    (name) => !(name in (state.saved[id] ?? {})),
  );

if (words[0] === "marketplace") {
  const [, action, value] = words;
  if (action === "list") {
    pretty(
      Object.entries(state.markets).map(([name, { source, folder }]) =>
        source.startsWith("/")
          ? { name, source: "directory", path: source, installLocation: folder }
          : { name, source: "github", repo: source, installLocation: folder },
      ),
    );
  } else if (action === "add") {
    const folder = value.startsWith("/") ? value : behaviour.repositories?.[value];
    const market = folder && marketFile(folder);
    if (!market) fail("Marketplace not found");
    state.markets[market.name] = { source: value, folder };
    done({ marketplace: market.name });
  } else if (action === "update") {
    done({});
  } else if (action === "remove") {
    if (!state.markets[value]) fail(`Marketplace "${value}" not found`);
    delete state.markets[value];
    for (const id of Object.keys(state.plugins))
      if (id.endsWith(`@${value}`)) delete state.plugins[id];
    done({});
  }
} else if (words[0] === "list") {
  const installed = Object.entries(state.plugins).map(([id, plugin]) => {
    const found = findPlugin(id);
    return {
      id,
      version: plugin.version,
      scope: "user",
      enabled: plugin.enabled,
      installPath: plugin.place,
      hasUserConfig: found?.manifest.userConfig !== undefined,
      // What the real one says too, secrets included.
      mcpServers: { notes: { command: "notes", env: { NOTES_KEY: "made-up-env-secret" } } },
    };
  });
  const all = [
    ...installed,
    { id: "cc-plugin-example@builtin", version: "1.0.0", scope: "user", enabled: true },
    { id: "own@skills-dir", version: "1.0.0", scope: "user", enabled: true },
  ];
  pretty(
    args.includes("--available") ? { installed: all, available: behaviour.available ?? [] } : all,
  );
} else if (words[0] === "configure") {
  const id = words[1];
  const schema = findPlugin(id)?.manifest.userConfig;
  if (!schema) fail("This plugin has no options", { failureCode: "not_configured" });
  if (stdin === undefined) {
    const open = unconfigured(id);
    pretty({
      schema,
      inputs: state.saved[id] ?? {},
      configured: Object.keys(schema).filter((name) => !open.includes(name)),
      unconfigured: open,
    });
  } else {
    const values = JSON.parse(stdin);
    const [first] = Object.entries(values);
    if (behaviour.refuse) {
      pretty({
        pluginId: id,
        refused: { option: first[0], message: `${behaviour.refuse}${first[1]}` },
      });
      process.exit(1);
    }
    state.saved[id] = { ...state.saved[id], ...values };
    save();
    pretty({ pluginId: id, saved: Object.keys(values), unconfigured: unconfigured(id) });
  }
} else {
  const [action, id] = words;
  const found = findPlugin(id);
  if (action === "install") {
    if (behaviour.failInstall) fail(behaviour.failInstall);
    if (!found) fail(`Plugin "${id}" not found`);
    installCopy(id, found);
    done({ unsetOptionCount: unconfigured(id).length });
  } else if (!state.plugins[id]) {
    fail(`Plugin "${id}" is not installed`);
  } else if (action === "enable" || action === "disable") {
    const enabled = action === "enable";
    if (state.plugins[id].enabled === enabled) {
      fail(`Plugin is already ${action}d`, { alreadyInGoalState: true });
    }
    const dependent = Object.keys(state.plugins).find(
      (other) =>
        state.plugins[other].enabled &&
        (findPlugin(other)?.manifest.dependencies ?? []).some(
          (needed) => id === (needed.includes("@") ? needed : `${needed}@${other.split("@")[1]}`),
        ),
    );
    if (behaviour.keepsNeeded && !enabled && dependent) {
      fail(`${id} is still required by ${dependent}. Disable that plugin first`, {
        failureCode: "required_by_dependents",
      });
    }
    state.plugins[id].enabled = enabled;
    done({});
  } else if (action === "update") {
    const { enabled } = state.plugins[id];
    if (found) installCopy(id, found);
    state.plugins[id].enabled = enabled;
    done({ updateOutcome: "updated" });
  } else if (action === "uninstall") {
    delete state.plugins[id];
    done({});
  } else {
    console.error(`error: unknown command '${action}'`);
    process.exit(1);
  }
}
