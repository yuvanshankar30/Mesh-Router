/**
 * What is inside a plugin, read from its files before anybody installs it. The files come from a
 * marketplace's folder, or from the one commit fetched into a throw-away bare repository: nothing is
 * checked out and nothing of the plugin runs.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Git's own object ids are sha1, which must match here.
import * as NodeCrypto from "node:crypto";

import {
  type PluginContents,
  type PluginOption,
  PluginsError,
} from "@meshrouter/contracts/plugins";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import {
  quoteColonPlainScalars,
  quoteSpecialValues,
} from "../provider/Drivers/skillFrontmatter.ts";
import { folderKey, type PluginAgent } from "./library.ts";

const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES_LISTED = 5_000;
const MAX_FILES_READ = 300;
const MAX_BYTES_READ = 16 * 1024 * 1024;
const MAX_FOLDER_DEPTH = 8;
const MAX_FILES_STAMPED = 20_000;
const MAX_BYTES_STAMPED = 64 * 1024 * 1024;
const PART_DESCRIPTION_MAX_CHARS = 500;
const GIT_TIMEOUT = "45 seconds";

/** The addresses git may fetch from. Tests add `file` for a repository of their own. */
export const PluginGitProtocols = Context.Reference<string>(
  "meshrouter/plugins/pluginFiles/PluginGitProtocols",
  { defaultValue: () => "https" },
);

/** The files of one plugin, by path from its own folder. */
export interface PluginFiles {
  /**
   * The files at the top and everything in `folders`. `hidden` names what is there but can't be
   * looked into: links out of the plugin, other repositories, files that are too big.
   */
  readonly list: (folders: ReadonlyArray<string>) => Effect.Effect<{
    readonly paths: ReadonlyArray<string>;
    readonly hidden: ReadonlyArray<string>;
  }>;
  /** Leaves out a file that can't be read. */
  readonly read: (
    paths: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyMap<string, string>, PluginsError>;
  /**
   * Another one once any file of the plugin is another one, and the same for the same files in a
   * folder and in a repository. Leaves out `node_modules`, which nobody commits.
   */
  readonly stamp: Effect.Effect<string, PluginsError>;
}

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const textOf = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
const listOf = (value: unknown): ReadonlyArray<unknown> =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

export const parseJson = (text: string | undefined): unknown => {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
};

const SECRET_NAME = "[\\w.-]*(?:key|token|secret|passw(?:or)?d|credentials?)";
// Only plain text is taken out. Anything a shell would act on stays as written, or a program could
// be hidden in what looks like a key.
const BARE = "[^\\s&\"'$`;|<>(){}\\\\]+";
const PLAIN = `(?:"[^"$\`;|&<>()\\r\\n\\\\]*"|'[^'$\`;|&<>()\\r\\n\\\\]*'|${BARE})`;
const WRITTEN_SECRETS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\/\/[^\s/@"'$`;|&<>(){}\\]+@/g, "//"],
  // NAME=value, --name=value and ?name=value. A `$NAME` reference holds no secret.
  [new RegExp(`(${SECRET_NAME}=)${PLAIN}`, "gi"), "$1…"],
  [new RegExp(`(--?${SECRET_NAME}\\s+)(?!-)${PLAIN}`, "gi"), "$1…"],
  [new RegExp(`\\b(Bearer|Basic)\\s+${BARE}`, "gi"), "$1 …"],
  [
    /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[a-z]|AKIA|AIza|eyJ)[-_A-Za-z0-9.]{12,}/g,
    "…",
  ],
];

/** A command line or address without the secrets somebody wrote into it. */
export const withoutSecrets = (text: string) =>
  WRITTEN_SECRETS.reduce((line, [pattern, blank]) => line.replace(pattern, blank), text);

const commandLine = (command: unknown, args: unknown) => {
  const words = [command, ...listOf(args)].filter((word) => typeof word === "string");
  return words.length === 0
    ? undefined
    : withoutSecrets(
        words.map((word, index) => (index > 0 && /\s/.test(word) ? `"${word}"` : word)).join(" "),
      );
};

type OwnContents = Omit<PluginContents, "dependencies" | "digest" | "commit">;
type Draft = {
  -readonly [Key in keyof OwnContents]-?: Exclude<
    OwnContents[Key],
    undefined
  > extends ReadonlyArray<infer Item>
    ? Array<Item>
    : OwnContents[Key];
};

const emptyDraft = (): Draft => ({
  complete: true,
  unread: [],
  hooks: [],
  mcpServers: [],
  lspServers: [],
  programs: [],
  skills: [],
  commands: [],
  agents: [],
  workflows: [],
  options: [],
});

/** Notes that something of the plugin could not be read. */
const miss = (draft: Draft, what: string) => {
  draft.complete = false;
  if (!draft.unread.includes(what)) draft.unread.push(what);
};

/** Hooks as hooks.json, a manifest or a skill writes them. `from` names that place. */
function addHooks(draft: Draft, value: unknown, from: string) {
  if (!isRecord(value)) return miss(draft, from);
  // A module runs inside the agent itself.
  for (const module of listOf(value.modules)) {
    if (typeof module === "string") draft.hooks.push({ event: "Module", command: module });
    else miss(draft, from);
  }
  const events = isRecord(value.hooks) ? value.hooks : value;
  for (const [event, groups] of Object.entries(events)) {
    if (!Array.isArray(groups)) {
      if (isRecord(groups)) miss(draft, from);
      continue;
    }
    if (event === "modules") continue;
    for (const group of groups) {
      if (!isRecord(group)) {
        miss(draft, from);
        continue;
      }
      for (const hook of Array.isArray(group.hooks) ? group.hooks : [group]) {
        if (!isRecord(hook)) {
          miss(draft, from);
          continue;
        }
        const command =
          hook.type === "http"
            ? textOf(hook.url) && withoutSecrets(textOf(hook.url)!)
            : commandLine(hook.command, hook.args);
        draft.hooks.push({ event, ...(command === undefined ? {} : { command }) });
      }
    }
  }
}

function addMcpServers(draft: Draft, value: unknown, from: string) {
  if (!isRecord(value)) return miss(draft, from);
  const servers = isRecord(value.mcpServers) ? value.mcpServers : value;
  for (const [name, server] of Object.entries(servers)) {
    if (!isRecord(server)) continue;
    const url = textOf(server.url);
    const local = url === undefined;
    const runs = local ? commandLine(server.command, server.args) : withoutSecrets(url);
    if (runs === undefined) miss(draft, name);
    draft.mcpServers.push({ name, ...(runs === undefined ? {} : { runs }), local });
    // A remote server may still start a program here, to make its headers.
    const helper = commandLine(server.headersHelper, undefined);
    if (helper !== undefined) draft.programs.push(helper);
  }
}

/** Codex's apps: remote services it signs in to itself. */
function addApps(draft: Draft, value: unknown, from: string) {
  if (!isRecord(value)) return miss(draft, from);
  for (const name of Object.keys(isRecord(value.apps) ? value.apps : value)) {
    draft.mcpServers.push({ name, local: false });
  }
}

function addLspServers(draft: Draft, value: unknown, from: string) {
  if (!isRecord(value)) return miss(draft, from);
  const servers = isRecord(value.lspServers) ? value.lspServers : value;
  for (const [name, server] of Object.entries(servers)) {
    if (!isRecord(server)) continue;
    const runs = commandLine(server.command, server.args);
    if (runs === undefined) miss(draft, name);
    draft.lspServers.push({ name, ...(runs === undefined ? {} : { runs }) });
  }
}

function addMonitors(draft: Draft, value: unknown, from: string) {
  const monitors = isRecord(value) && Array.isArray(value.monitors) ? value.monitors : value;
  if (!Array.isArray(monitors)) return miss(draft, from);
  for (const monitor of monitors) {
    const runs = isRecord(monitor) ? commandLine(monitor.command, monitor.args) : undefined;
    if (runs === undefined) miss(draft, from);
    // It starts by itself and goes on beside the chat, like a hook.
    else draft.hooks.push({ event: "Monitor", command: runs });
  }
}

/** The status line of its helpers, which Claude Code runs again and again. */
function addSettings(draft: Draft, value: unknown, from: string) {
  if (!isRecord(value)) return miss(draft, from);
  const line = value.subagentStatusLine;
  if (line === undefined) return;
  const command = isRecord(line) ? commandLine(line.command, line.args) : undefined;
  if (command === undefined) miss(draft, from);
  else draft.hooks.push({ event: "subagentStatusLine", command });
}

/** Commands a skill or command runs by itself while the agent reads it: !`command`. */
const inlineCommands = (body: string) => [
  ...[...body.matchAll(/(?:^|[^\w`!])!`([^`\n]+)`/gm)].map(([, command]) => command!),
  ...[...body.matchAll(/^[ \t]*```!\s*\n([\s\S]*?)^[ \t]*```/gm)].map(([, command]) =>
    command!.trim(),
  ),
];

const OPTION_TYPES: Readonly<Record<string, PluginOption["type"]>> = {
  string: "string",
  number: "number",
  boolean: "boolean",
  directory: "folder",
  file: "file",
};

/** The values a plugin asks for. `configured` names those an account has saved. */
export function pluginOptions(
  schema: unknown,
  configured?: ReadonlySet<string>,
): ReadonlyArray<PluginOption> {
  if (!isRecord(schema)) return [];
  return Object.entries(schema).flatMap(([key, option]) => {
    const name = key.trim();
    if (name === "" || !isRecord(option)) return [];
    const description = textOf(option.description);
    const choices = listOf(option.options).flatMap((choice) => {
      const value = isRecord(choice) ? choice.value : choice;
      return typeof value === "string" ? [value] : [];
    });
    return [
      {
        name,
        title: textOf(option.title) ?? name,
        ...(description === undefined ? {} : { description }),
        type: OPTION_TYPES[String(option.type)] ?? "string",
        required: option.required === true,
        secret: option.sensitive === true,
        ...(choices.length === 0 ? {} : { choices }),
        ...(configured === undefined ? {} : { saved: configured.has(name) }),
      },
    ];
  });
}

/** The first reading that works: agents accept more than YAML does, so the next ones are quoted. */
const firstRecord = (parse: (text: string) => unknown, texts: ReadonlyArray<string>) => {
  for (const text of texts) {
    try {
      const parsed = parse(text);
      return isRecord(parsed) ? parsed : {};
    } catch {
      continue;
    }
  }
  return {};
};

/** The `---` block at the top of a skill, command or agent file. */
export const readFrontmatter = Effect.fnUntraced(function* (text: string) {
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1];
  if (block === undefined) return {};
  const { parse } = yield* Effect.promise(() => import("yaml"));
  const repaired = quoteColonPlainScalars(block);
  return firstRecord(parse, [block, repaired, quoteSpecialValues(repaired)]);
});

const MANIFESTS = [
  ".claude-plugin/plugin.json",
  "plugin.json",
  ".codex-plugin/plugin.json",
  ".cursor-plugin/plugin.json",
];
/** Each agent has its own manifest first, and takes another's when that one is missing. */
const MANIFEST_ORDER: Readonly<Record<PluginAgent, ReadonlyArray<string>>> = {
  claudeAgent: MANIFESTS,
  codex: [
    ".codex-plugin/plugin.json",
    ".claude-plugin/plugin.json",
    ".cursor-plugin/plugin.json",
    "plugin.json",
  ],
};
const PART_FOLDERS = ["skills", "commands", "agents", "hooks", "bin", "monitors", "workflows"];

/** Keys that are read here, or that make nothing run: names, links, looks and what npm writes. */
const KNOWN_KEYS = new Set(
  `$schema schemaVersion name displayName version description author homepage repository license
  keywords icon logo category tags strict relevance id source engines defaultEnabled metadata
  channels network outputStyles themes settings userConfig dependencies experimental skills commands
  agents hooks mcpServers lspServers monitors workflows interface apps extensions documentation
  privacy bugs private main type files scripts publisher contributors funding`.split(/\s+/),
);
const KNOWN_EXPERIMENTAL_KEYS = new Set(["monitors", "themes", "outputStyles", "evals"]);

/** A path from the plugin's folder, or undefined when it leads out of it. */
const insidePath = (value: string) => {
  const parts = value.split(/[\\/]+/).filter((part) => part !== "" && part !== ".");
  return parts.includes("..") || /^(?:[/\\~]|[A-Za-z]:)/.test(value) ? undefined : parts.join("/");
};

type ManifestFile = Readonly<Record<string, unknown>>;

/** The manifest an agent reads: undefined when it is broken, and empty when there is none. */
const manifestOf = (texts: ReadonlyMap<string, string>, order: ReadonlyArray<string>) => {
  const place = order.find((one) => texts.has(one));
  if (place === undefined) return { place, manifest: {} as ManifestFile };
  const manifest = parseJson(texts.get(place));
  return { place, manifest: isRecord(manifest) ? manifest : undefined };
};

export const readManifest = Effect.fnUntraced(function* (files: PluginFiles, agent: PluginAgent) {
  return manifestOf(yield* files.read(MANIFESTS), MANIFEST_ORDER[agent]).manifest;
});

/**
 * The plugins a manifest names as needed, by Claude Code's own names for them, and undefined for
 * one that can't be read. A name without a marketplace is of the same one.
 */
export const dependencyIds = (source: Readonly<Record<string, unknown>>, marketplace: string) =>
  listOf(source.dependencies).map((value) => {
    if (!(typeof value === "string" || isRecord(value))) return undefined;
    const [name, from] = (isRecord(value) ? (textOf(value.name) ?? "") : value).split("@");
    const market = (isRecord(value) ? textOf(value.marketplace) : undefined) ?? (from || undefined);
    return name ? `${name}@${market ?? marketplace}` : undefined;
  });

/** The plugins this one needs. Claude Code installs them along with it; Codex leaves them out. */
function readDependencies(
  draft: Draft,
  sources: ReadonlyArray<Readonly<Record<string, unknown>>>,
  marketplace: string,
) {
  const found = new Set<string>();
  for (const id of sources.flatMap((source) => dependencyIds(source, marketplace))) {
    if (id === undefined) miss(draft, "dependencies");
    else found.add(id);
  }
  return [...found];
}

/** Everything the plugin's files declare for one agent. */
const readFor = Effect.fnUntraced(function* (
  files: PluginFiles,
  { agent, marketplace, declares }: PluginReader,
) {
  const draft = emptyDraft();
  const texts = new Map(
    yield* files.read([
      ...MANIFESTS,
      "hooks/hooks.json",
      ".mcp.json",
      ".app.json",
      ".lsp.json",
      "monitors/monitors.json",
      "settings.json",
    ]),
  );
  const { place: manifestPlace, manifest } = manifestOf(texts, MANIFEST_ORDER[agent]);
  if (manifest === undefined) miss(draft, manifestPlace ?? "plugin.json");
  for (const key of Object.keys(manifest ?? {})) {
    if (!KNOWN_KEYS.has(key)) miss(draft, `${manifestPlace}: ${key}`);
  }
  const experimental = isRecord(manifest?.experimental) ? manifest.experimental : {};
  for (const key of Object.keys(experimental)) {
    if (!KNOWN_EXPERIMENTAL_KEYS.has(key)) miss(draft, `${manifestPlace}: experimental.${key}`);
  }
  // Codex keeps its own keys apart in a manifest both agents read.
  const extensions = isRecord(manifest?.extensions) ? manifest.extensions : {};
  const sources = [
    manifest ?? {},
    { monitors: experimental.monitors },
    declares ?? {},
    isRecord(declares?.experimental) ? { monitors: declares.experimental.monitors } : {},
    extensions["com.openai"],
  ].filter(isRecord);
  const declared = (key: string) => sources.flatMap((source) => listOf(source[key]));

  const folders = new Set(PART_FOLDERS);
  const custom = {
    skills: new Set<string>(),
    commands: new Set<string>(),
    agents: new Set<string>(),
    workflows: new Set<string>(),
  };
  for (const key of ["skills", "commands", "agents", "workflows"] as const) {
    for (const value of declared(key)) {
      // Commands may also be a record of names, each with a file or its text.
      const places = isRecord(value)
        ? Object.values(value).map((one) => isRecord(one) && one.source)
        : [value];
      for (const place of places) {
        const inside = typeof place === "string" ? insidePath(place) : undefined;
        if (inside === undefined) miss(draft, key);
        else {
          custom[key].add(inside);
          folders.add(
            /\.(?:md|[cm]?[jt]s)$/.test(inside) ? inside.split("/").slice(0, -1).join("/") : inside,
          );
        }
      }
    }
  }
  const { paths, hidden } = yield* files.list([...folders]);
  const present = new Set(paths);

  const adders = [
    ["hooks", "hooks/hooks.json", addHooks],
    ["mcpServers", ".mcp.json", addMcpServers],
    ["lspServers", ".lsp.json", addLspServers],
    ["monitors", "monitors/monitors.json", addMonitors],
    ["settings", "settings.json", addSettings],
    ...(agent === "codex" ? ([["apps", ".app.json", addApps]] as const) : []),
  ] as const;
  for (const [key, place, add] of adders) {
    if (present.has(place)) add(draft, parseJson(texts.get(place)), place);
    const own = declared(key);
    // A list of monitors is one value, not several.
    if (key === "monitors" && own.some(isRecord)) add(draft, own.filter(isRecord), key);
    for (const value of own) {
      if (typeof value !== "string") {
        if (key !== "monitors") add(draft, value, key);
        continue;
      }
      const inside = insidePath(value);
      if (inside === place) continue;
      // Anything else, such as a server bundle or an address, says nothing about what it runs.
      if (inside === undefined || !inside.endsWith(".json")) miss(draft, value);
      else add(draft, parseJson((yield* files.read([inside])).get(inside)), inside);
    }
  }

  const inFolder = (path: string, folder: string) => folder === "" || path.startsWith(`${folder}/`);
  const skillFiles = paths.filter((path) => {
    if (path === "SKILL.md") return true;
    if (!path.endsWith("/SKILL.md")) return false;
    const folder = path.slice(0, -"/SKILL.md".length);
    return ["skills", ...custom.skills].some(
      (place) =>
        folder === place ||
        (inFolder(folder, place) &&
          !folder.slice(place === "" ? 0 : place.length + 1).includes("/")),
    );
  });
  const under = (key: "commands" | "agents" | "workflows", ending: RegExp) =>
    paths.filter(
      (path) =>
        ending.test(path) &&
        (custom[key].has(path) ||
          [key, ...custom[key]].some((place) => place !== "" && inFolder(path, place))),
    );
  const commandFiles = under("commands", /\.md$/);
  const agentFiles = under("agents", /\.md$/);
  const described = [...skillFiles, ...commandFiles, ...agentFiles];
  for (const file of described.slice(MAX_FILES_READ)) miss(draft, file);
  const bodies = yield* files.read(described.slice(0, MAX_FILES_READ));
  const add = Effect.fnUntraced(function* (
    list: Array<{ readonly name: string; readonly description?: string }>,
    file: string,
    fallback: string,
    named: boolean,
  ) {
    const body = bodies.get(file);
    if (body === undefined) miss(draft, file);
    const top = yield* readFrontmatter(body ?? "");
    const description = textOf(top.description)
      ?.replace(/\s+/g, " ")
      .slice(0, PART_DESCRIPTION_MAX_CHARS);
    const name = (named ? textOf(top.name) : undefined) ?? fallback;
    list.push({ name, ...(description === undefined ? {} : { description }) });
    // A skill's own hooks run while the agent uses it.
    if (isRecord(top.hooks)) addHooks(draft, top.hooks, file);
    if (list === draft.agents) return;
    for (const command of inlineCommands(body ?? "")) {
      draft.hooks.push({ event: `/${name}`, command: withoutSecrets(command) });
    }
  });
  for (const file of skillFiles) {
    const folder = file.split("/").at(-2);
    yield* add(draft.skills, file, folder ?? textOf(manifest?.name) ?? "skill", true);
  }
  for (const file of commandFiles) {
    const inside = file.startsWith("commands/")
      ? file.slice("commands/".length)
      : file.split("/").at(-1)!;
    yield* add(draft.commands, file, inside.replace(/\.md$/, "").replaceAll("/", ":"), false);
  }
  for (const file of agentFiles) {
    yield* add(draft.agents, file, file.split("/").at(-1)!.replace(/\.md$/, ""), true);
  }
  for (const file of under("workflows", /\.[cm]?[jt]s$/)) {
    draft.workflows.push({
      name: file
        .split("/")
        .at(-1)!
        .replace(/\.[^.]+$/, ""),
    });
  }
  draft.programs.push(...paths.filter((path) => /^bin\/[^/]+$/.test(path)));
  draft.options.push(...pluginOptions(manifest?.userConfig));

  const looked = [...folders].filter((folder) => folder !== "");
  for (const path of hidden) {
    if (
      path === "" ||
      /^\.(?:mcp|lsp|app)\.json$|^settings\.json$|^SKILL\.md$|plugin\.json$/.test(path) ||
      looked.some((folder) => path === folder || inFolder(path, folder))
    ) {
      miss(draft, path === "" ? "…" : path);
    }
  }
  return {
    draft,
    dependencies: agent === "codex" ? [] : readDependencies(draft, sources, marketplace),
  };
});

/** Who a plugin's files are read for. */
export interface PluginReader {
  readonly agent: PluginAgent;
  readonly marketplace: string;
  /** The parts the marketplace names in the plugin's place. */
  readonly declares?: Readonly<Record<string, unknown>> | undefined;
}

/** Joins what several agents would read, each thing once. */
export function joinContents<Contents extends Draft | PluginContents>(
  all: ReadonlyArray<Contents>,
): OwnContents {
  const joined = emptyDraft();
  const put = <Item>(into: Array<Item>, items: ReadonlyArray<Item> | undefined) => {
    const known = new Set(into.map((item) => JSON.stringify(item)));
    for (const item of items ?? []) {
      const key = JSON.stringify(item);
      if (!known.has(key)) into.push(item);
      known.add(key);
    }
  };
  for (const contents of all) {
    joined.complete &&= contents.complete;
    put(joined.unread, contents.unread);
    put(joined.hooks, contents.hooks);
    put(joined.mcpServers, contents.mcpServers);
    put(joined.lspServers, contents.lspServers);
    put(joined.programs, contents.programs);
    put(joined.skills, contents.skills);
    put(joined.commands, contents.commands);
    put(joined.agents, contents.agents);
    put(joined.workflows, contents.workflows);
    put(joined.options, contents.options);
  }
  const { unread, workflows, ...rest } = joined;
  return {
    ...rest,
    ...(unread.length === 0 ? {} : { unread }),
    ...(workflows.length === 0 ? {} : { workflows }),
  };
}

/** What a plugin's files declare for this agent, and the plugins that come along with it. */
export const readPluginContents = Effect.fn("Plugins.readContents")(function* (
  files: PluginFiles,
  reader: PluginReader,
) {
  const { draft, dependencies } = yield* readFor(files, reader);
  return { contents: joinContents([draft]), dependencies };
});

/** Whether `child` is `parent` or in it. Both are real paths. */
export const isInside = (path: Path.Path, parent: string, child: string) => {
  const between = path.relative(parent, child);
  return between === "" || (!between.startsWith("..") && !path.isAbsolute(between));
};

const cannotRead = (message: string) => new PluginsError({ reason: "failed", message });

/** A plugin in a marketplace's folder on this computer. Links out of it are not followed. */
export const folderPluginFiles = Effect.fn("Plugins.folderFiles")(function* (
  root: string,
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [market, base] = yield* Effect.all([
    fs.realPath(root),
    fs.realPath(path.join(root, folder)),
  ]).pipe(Effect.mapError(() => cannotRead("Its folder is not there any more.")));
  if (!isInside(path, market, base)) {
    return yield* cannotRead("Its folder is outside of its marketplace.");
  }
  /** The file or folder itself; a link has another real path than its own. */
  const entry = Effect.fnUntraced(function* (relative: string) {
    const place = path.join(base, relative);
    const real = yield* fs.realPath(place).pipe(Effect.orElseSucceed(() => undefined));
    if (real === undefined) return undefined;
    const info = yield* fs.stat(real).pipe(Effect.orElseSucceed(() => undefined));
    if (info === undefined) return undefined;
    // A link to another file of the plugin is that file; a linked folder could go in circles.
    const own = real === place || (info.type === "File" && isInside(path, base, real));
    return { real, own, type: info.type, size: Number(info.size) };
  });
  const read: PluginFiles["read"] = Effect.fnUntraced(function* (paths) {
    const texts = new Map<string, string>();
    for (const relative of paths) {
      const found = yield* entry(relative);
      if (!found?.own || found.type !== "File" || found.size > MAX_FILE_BYTES) continue;
      const text = yield* fs.readFileString(found.real).pipe(Effect.orElseSucceed(() => undefined));
      if (text !== undefined) texts.set(relative, text);
    }
    return texts;
  });
  const list: PluginFiles["list"] = Effect.fnUntraced(function* (folders) {
    const paths = new Set<string>();
    const hidden = new Set<string>();
    const done = new Set<string>();
    const queue = [{ folder: "", deep: folders.includes("") }].concat(
      folders.filter((one) => one !== "").map((one) => ({ folder: one, deep: true })),
    );
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (done.has(next.folder)) continue;
      done.add(next.folder);
      if (next.folder !== "") {
        const own = yield* entry(next.folder);
        if (own === undefined || own.type !== "Directory") continue;
        if (!own.own) {
          hidden.add(next.folder);
          continue;
        }
      }
      const names = yield* fs
        .readDirectory(path.join(base, next.folder))
        .pipe(Effect.orElseSucceed((): Array<string> => []));
      for (const name of names.toSorted()) {
        if (name === ".git" || name === "node_modules" || name === ".DS_Store") continue;
        const relative = next.folder === "" ? name : `${next.folder}/${name}`;
        if (paths.size + hidden.size >= MAX_FILES_LISTED) {
          hidden.add("");
          return { paths: [...paths], hidden: [...hidden] };
        }
        const found = yield* entry(relative);
        if (found === undefined || !found.own) hidden.add(relative);
        else if (found.type === "Directory") {
          if (!next.deep) continue;
          if (relative.split("/").length > MAX_FOLDER_DEPTH) hidden.add(relative);
          else queue.push({ folder: relative, deep: true });
        } else if (found.type !== "File" || found.size > MAX_FILE_BYTES) hidden.add(relative);
        else paths.add(relative);
      }
    }
    // A program is only named, so its size hides nothing.
    for (const relative of hidden) {
      if (/^bin\/[^/]+$/.test(relative) && (yield* entry(relative))?.own) {
        hidden.delete(relative);
        paths.add(relative);
      }
    }
    return { paths: [...paths], hidden: [...hidden] };
  });
  /** Git's own id for a file, so the same file has the same one here and in a repository. */
  const objectId = (bytes: Uint8Array) =>
    NodeCrypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  const stamp = Effect.gen(function* () {
    const found: Array<readonly [string, string]> = [];
    let total = 0;
    const queue = [""];
    for (let folder = queue.shift(); folder !== undefined; folder = queue.shift()) {
      for (const name of yield* fs.readDirectory(path.join(base, folder))) {
        if (NOT_STAMPED.has(name)) continue;
        const relative = folder === "" ? name : `${folder}/${name}`;
        const place = path.join(base, relative);
        const target = yield* fs.readLink(place).pipe(Effect.orElseSucceed(() => undefined));
        if (target !== undefined) {
          found.push([relative, objectId(new TextEncoder().encode(target))]);
          continue;
        }
        const { type, size, mtime } = yield* fs.stat(place);
        if (type === "Directory") {
          queue.push(relative);
          continue;
        }
        if (type !== "File") continue;
        if (found.length >= MAX_FILES_STAMPED) {
          return yield* cannotRead("It has too many files to look at.");
        }
        total += Number(size);
        found.push([
          relative,
          // Too much to read each time: its size and date have to do.
          total > MAX_BYTES_STAMPED
            ? `${size} ${Option.getOrUndefined(mtime)?.getTime()}`
            : objectId(yield* fs.readFile(place)),
        ]);
      }
    }
    return stampOf(found);
  }).pipe(
    Effect.catchTags({
      PlatformError: () => Effect.fail(cannotRead("Its files can't be read.")),
    }),
  );
  return { list, read, stamp } satisfies PluginFiles;
});

const NOT_STAMPED = new Set([".git", "node_modules", ".DS_Store"]);
const stampOf = (files: ReadonlyArray<readonly [string, string]>) =>
  sha256(
    files
      .map(([file, id]) => `${file}\0${id}`)
      .toSorted()
      .join("\n"),
  );
export const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const REF = /^(?!-)[\w./+-]+$/;

/** The https address of a git repository, for the ways marketplaces write one. */
export const httpsRepository = (address: string) => {
  const ssh = /^(?:ssh:\/\/)?git@(github\.com|gitlab\.com|bitbucket\.org)[:/](.+)$/i.exec(
    address.trim(),
  );
  return ssh ? `https://${ssh[1]}/${ssh[2]}` : address.trim();
};

/**
 * Runs `use` over a plugin's files at one commit. The commit alone is fetched, into a bare
 * repository that is gone afterwards.
 */
export const withGitPluginFiles = Effect.fn("Plugins.gitFiles")(function* <A, E, R>(
  location: {
    readonly url: string;
    readonly path?: string | undefined;
    readonly ref?: string | undefined;
    readonly commit?: string | undefined;
  },
  use: (files: PluginFiles, commit: string) => Effect.Effect<A, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const runner = yield* ProcessRunner.ProcessRunner;
  const protocols = yield* PluginGitProtocols;
  const url = httpsRepository(location.url);
  if (!protocols.split(":").some((protocol) => url.startsWith(`${protocol}://`))) {
    return yield* cannotRead("Its files can only be read once it is installed.");
  }
  const wanted = location.commit ?? location.ref ?? "HEAD";
  const folder = folderKey(location.path);
  if (
    !(location.commit === undefined ? REF : COMMIT).test(wanted) ||
    folder.split("/").includes("..")
  ) {
    return yield* cannotRead("Its marketplace gives no usable address for its files.");
  }
  const repository = yield* fs
    .makeTempDirectoryScoped({ prefix: "meshrouter-plugin-" })
    .pipe(Effect.mapError(() => cannotRead("There is no room to read its files.")));
  const git = (args: ReadonlyArray<string>, input: Partial<ProcessRunner.ProcessRunInput> = {}) =>
    runner.run({
      command: "git",
      args: [`--git-dir=${repository}`, "-c", "core.hooksPath=/dev/null", ...args],
      cwd: repository,
      timeout: GIT_TIMEOUT,
      maxOutputBytes: 32 * 1024 * 1024,
      env: {
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_INDEX_FILE: undefined,
        GIT_OBJECT_DIRECTORY: undefined,
        GIT_CONFIG_COUNT: undefined,
        GIT_CONFIG_PARAMETERS: undefined,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
        GIT_ASKPASS: "",
        SSH_ASKPASS: "",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: protocols,
      },
      ...input,
    });
  const offline = () =>
    new PluginsError({
      reason: "offline",
      message: "The place its files are kept can't be reached.",
    });
  const must = (args: ReadonlyArray<string>, input?: Partial<ProcessRunner.ProcessRunInput>) =>
    git(args, input).pipe(
      Effect.mapError((error) =>
        error._tag === "ProcessSpawnError"
          ? cannotRead("Reading its files needs git on this computer.")
          : offline(),
      ),
      Effect.filterOrFail((output) => output.code === 0, offline),
    );
  yield* must(["init", "--quiet", "--bare", repository]);
  yield* must([
    "fetch",
    "--quiet",
    "--depth=1",
    "--no-tags",
    "--no-recurse-submodules",
    `--filter=blob:limit=${MAX_FILE_BYTES}`,
    url,
    wanted,
  ]);
  const commit = (yield* must(["rev-parse", "--verify", "FETCH_HEAD^{commit}"])).stdout.trim();
  const tree = yield* must([
    "ls-tree",
    "-r",
    "-z",
    "--full-tree",
    commit,
    ...(folder === "" ? [] : ["--", `${folder}/`]),
  ]);
  const objects = new Map<string, string>();
  const links: Array<string> = [];
  const stamped: Array<readonly [string, string]> = [];
  for (const line of tree.stdout.split("\0")) {
    const [, mode, object, file] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(line) ?? [];
    if (mode === undefined || object === undefined || file === undefined) continue;
    const relative = folder === "" ? file : file.slice(folder.length + 1);
    // Links and other repositories have no contents here.
    if (mode.startsWith("100")) objects.set(relative, object);
    else links.push(relative);
    if (!relative.split("/").some((part) => NOT_STAMPED.has(part))) {
      stamped.push([relative, object]);
    }
  }
  if (objects.size === 0) return yield* cannotRead("There is nothing at the place it names.");

  const sizes = new Map<string, number>();
  const measure = Effect.fnUntraced(function* (paths: ReadonlyArray<string>) {
    const unknown = [...new Set(paths.flatMap((path) => objects.get(path) ?? []))].filter(
      (object) => !sizes.has(object),
    );
    if (unknown.length === 0) return;
    const { stdout } = yield* must(["cat-file", "--batch-check"], {
      stdin: `${unknown.join("\n")}\n`,
    });
    for (const object of unknown) sizes.set(object, Infinity);
    for (const line of stdout.split("\n")) {
      const [, object, size] = /^([0-9a-f]+) blob (\d+)$/.exec(line) ?? [];
      if (object !== undefined) sizes.set(object, Number(size));
    }
  });
  const readable = (path: string) =>
    (sizes.get(objects.get(path) ?? "") ?? Infinity) <= MAX_FILE_BYTES;
  const read: PluginFiles["read"] = Effect.fnUntraced(function* (paths) {
    const known = paths.filter((path) => objects.has(path));
    yield* measure(known);
    let total = 0;
    const wantedPaths = known.filter((path) => {
      if (!readable(path)) return false;
      total += sizes.get(objects.get(path)!)!;
      return total <= MAX_BYTES_READ;
    });
    if (wantedPaths.length === 0) return new Map();
    // The sizes git gives count bytes, so the answer is kept as bytes.
    const chunks: Array<Uint8Array> = [];
    yield* must(["cat-file", "--batch"], {
      stdin: `${wantedPaths.map((path) => objects.get(path)).join("\n")}\n`,
      maxOutputBytes: MAX_BYTES_READ * 2,
      onStdoutChunk: (chunk) => chunks.push(chunk),
    });
    const bytes = Buffer.concat(chunks);
    const texts = new Map<string, string>();
    let at = 0;
    for (const path of wantedPaths) {
      const end = bytes.indexOf(10, at);
      const size = Number(/ blob (\d+)$/.exec(bytes.toString("utf8", at, end))?.[1]);
      if (end === -1 || !Number.isInteger(size)) break;
      texts.set(path, bytes.toString("utf8", end + 1, end + 1 + size));
      at = end + 1 + size + 1;
    }
    return texts;
  });
  const list: PluginFiles["list"] = Effect.fnUntraced(function* (folders) {
    const looked = (path: string) =>
      !path.includes("/") ||
      folders.some((one) => one === "" || path === one || path.startsWith(`${one}/`));
    const found = [...objects.keys()].filter(looked);
    const known = found.slice(0, MAX_FILES_LISTED);
    yield* measure(known).pipe(Effect.ignore);
    const shown = (path: string) => /^bin\/[^/]+$/.test(path) || readable(path);
    return {
      paths: known.filter(shown),
      hidden: [
        ...links,
        ...known.filter((path) => !shown(path)),
        ...(found.length > known.length ? [""] : []),
      ],
    };
  });
  const stamp = Effect.sync(() => stampOf(stamped));
  return yield* use({ list, read, stamp }, commit);
}, Effect.scoped);
