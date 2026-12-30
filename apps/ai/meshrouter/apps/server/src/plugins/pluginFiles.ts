/**
 * What is inside a plugin, read from its files before anybody installs it. The files come from a
 * marketplace's folder, or from the one commit fetched into a throw-away bare repository: nothing is
 * checked out and nothing of the plugin runs.
 */
import { type PluginContents, type PluginOption, PluginsError } from "@t3tools/contracts/plugins";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import {
  quoteColonPlainScalars,
  quoteSpecialValues,
} from "../provider/Drivers/skillFrontmatter.ts";
import { folderKey } from "./library.ts";

const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES_LISTED = 5_000;
const MAX_FILES_READ = 300;
const MAX_BYTES_READ = 16 * 1024 * 1024;
const MAX_FOLDER_DEPTH = 8;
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
const WRITTEN_SECRETS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\/\/[^\s/@"']+@/g, "//"],
  // NAME=value, --name=value and ?name=value. A `$NAME` reference holds no secret.
  [new RegExp(`(${SECRET_NAME}=)(?!["']?\\$)(?:"[^"]*"|'[^']*'|[^\\s&"']+)`, "gi"), "$1…"],
  [new RegExp(`(--?${SECRET_NAME}\\s+)(?!["']?\\$|-)(?:"[^"]*"|'[^']*'|\\S+)`, "gi"), "$1…"],
  [/\b(Bearer|Basic)\s+(?!["']?\$)[^\s"']+/gi, "$1 …"],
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

type Draft = {
  -readonly [Key in keyof PluginContents]: PluginContents[Key] extends ReadonlyArray<infer Item>
    ? Array<Item>
    : PluginContents[Key];
};

const emptyDraft = (): Draft => ({
  complete: true,
  hooks: [],
  mcpServers: [],
  lspServers: [],
  programs: [],
  skills: [],
  commands: [],
  agents: [],
  options: [],
});

/** Hooks as hooks.json, a manifest or a skill writes them. */
function addHooks(draft: Draft, value: unknown) {
  if (!isRecord(value)) {
    draft.complete = false;
    return;
  }
  // A module runs inside the agent itself.
  for (const module of listOf(value.modules)) {
    if (typeof module === "string") draft.hooks.push({ event: "Module", command: module });
  }
  const events = isRecord(value.hooks) ? value.hooks : value;
  for (const [event, groups] of Object.entries(events)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isRecord(group)) continue;
      for (const hook of Array.isArray(group.hooks) ? group.hooks : [group]) {
        if (!isRecord(hook)) continue;
        const command =
          hook.type === "http"
            ? textOf(hook.url) && withoutSecrets(textOf(hook.url)!)
            : commandLine(hook.command, hook.args);
        draft.hooks.push({ event, ...(command === undefined ? {} : { command }) });
      }
    }
  }
}

function addMcpServers(draft: Draft, value: unknown) {
  if (!isRecord(value)) {
    draft.complete = false;
    return;
  }
  const servers = isRecord(value.mcpServers) ? value.mcpServers : value;
  for (const [name, server] of Object.entries(servers)) {
    if (!isRecord(server) || draft.mcpServers.some((other) => other.name === name)) continue;
    const url = textOf(server.url);
    const local = url === undefined;
    const runs = local ? commandLine(server.command, server.args) : withoutSecrets(url);
    if (runs === undefined) draft.complete = false;
    draft.mcpServers.push({ name, ...(runs === undefined ? {} : { runs }), local });
    // A remote server may still start a program here, to make its headers.
    const helper = commandLine(server.headersHelper, undefined);
    if (helper !== undefined) draft.programs.push(helper);
  }
}

function addLspServers(draft: Draft, value: unknown) {
  if (!isRecord(value)) {
    draft.complete = false;
    return;
  }
  const servers = isRecord(value.lspServers) ? value.lspServers : value;
  for (const [name, server] of Object.entries(servers)) {
    if (!isRecord(server) || draft.lspServers.some((other) => other.name === name)) continue;
    const runs = commandLine(server.command, server.args);
    draft.lspServers.push({ name, ...(runs === undefined ? {} : { runs }) });
  }
}

function addMonitors(draft: Draft, value: unknown) {
  const monitors = isRecord(value) && Array.isArray(value.monitors) ? value.monitors : value;
  if (!Array.isArray(monitors)) {
    draft.complete = false;
    return;
  }
  for (const monitor of monitors) {
    const runs = isRecord(monitor) ? commandLine(monitor.command, monitor.args) : undefined;
    if (runs === undefined) draft.complete = false;
    else draft.programs.push(runs);
  }
}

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

const MANIFESTS = [".claude-plugin/plugin.json", "plugin.json", ".codex-plugin/plugin.json"];
const PART_FOLDERS = ["skills", "commands", "agents", "hooks", "bin", "monitors"];

/** A path from the plugin's folder, or undefined when it leads out of it. */
const insidePath = (value: string) => {
  const parts = value.split(/[\\/]+/).filter((part) => part !== "" && part !== ".");
  return parts.includes("..") || /^(?:[/\\~]|[A-Za-z]:)/.test(value) ? undefined : parts.join("/");
};

/** The manifest's first readable place. */
const manifestOf = (texts: ReadonlyMap<string, string>) => {
  for (const place of MANIFESTS) {
    const text = texts.get(place);
    if (text === undefined) continue;
    const manifest = parseJson(text);
    return isRecord(manifest) ? manifest : undefined;
  }
  return {};
};

export const readManifest = Effect.fnUntraced(function* (files: PluginFiles) {
  return manifestOf(yield* files.read(MANIFESTS));
});

/**
 * Everything the plugin's files declare. `declares` are the parts its marketplace names in the
 * plugin's place.
 */
export const readPluginContents = Effect.fn("Plugins.readContents")(function* (
  files: PluginFiles,
  declares: Readonly<Record<string, unknown>> = {},
) {
  const draft = emptyDraft();
  const texts = new Map(
    yield* files.read([
      ...MANIFESTS,
      "hooks/hooks.json",
      ".mcp.json",
      ".lsp.json",
      "monitors/monitors.json",
    ]),
  );
  const manifest = manifestOf(texts);
  if (manifest === undefined) draft.complete = false;
  // Codex keeps its own keys apart in a manifest both agents read.
  const extensions = isRecord(manifest?.extensions) ? manifest.extensions : {};
  const sources = [manifest ?? {}, declares, extensions["com.openai"]].filter(isRecord);
  const declared = (key: string) => sources.flatMap((source) => listOf(source[key]));

  const folders = new Set(PART_FOLDERS);
  const custom = {
    skills: new Set<string>(),
    commands: new Set<string>(),
    agents: new Set<string>(),
  };
  for (const key of ["skills", "commands", "agents"] as const) {
    for (const value of declared(key)) {
      // Commands may also be a record of names, each with a file or its text.
      const places = isRecord(value)
        ? Object.values(value).map((one) => isRecord(one) && one.source)
        : [value];
      for (const place of places) {
        if (typeof place !== "string") {
          draft.complete = false;
          continue;
        }
        const inside = insidePath(place);
        if (inside === undefined) draft.complete = false;
        else {
          custom[key].add(inside);
          folders.add(inside.endsWith(".md") ? inside.split("/").slice(0, -1).join("/") : inside);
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
  ] as const;
  for (const [key, place, add] of adders) {
    const values: Array<unknown> = present.has(place) ? [parseJson(texts.get(place))] : [];
    const own = declared(key);
    // A list of monitors is one value, not several.
    if (key === "monitors" && own.some(isRecord)) values.push(own.filter(isRecord));
    for (const value of own) {
      if (typeof value !== "string") {
        if (key !== "monitors") values.push(value);
        continue;
      }
      const inside = insidePath(value);
      if (inside === place) continue;
      // Anything else, such as a server bundle or an address, says nothing about what it runs.
      if (inside === undefined || !inside.endsWith(".json")) draft.complete = false;
      else values.push(parseJson((yield* files.read([inside])).get(inside)));
    }
    for (const value of values) add(draft, value);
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
  const markdown = (key: "commands" | "agents") =>
    paths.filter(
      (path) =>
        path.endsWith(".md") &&
        (custom[key].has(path) ||
          [key, ...custom[key]].some((place) => place !== "" && inFolder(path, place))),
    );
  const commandFiles = markdown("commands");
  const agentFiles = markdown("agents");
  const described = [...skillFiles, ...commandFiles, ...agentFiles];
  if (described.length > MAX_FILES_READ) draft.complete = false;
  const bodies = yield* files.read(described.slice(0, MAX_FILES_READ));
  const add = Effect.fnUntraced(function* (
    list: Array<{ readonly name: string; readonly description?: string }>,
    file: string,
    fallback: string,
    named: boolean,
  ) {
    const body = bodies.get(file);
    if (body === undefined) draft.complete = false;
    const top = yield* readFrontmatter(body ?? "");
    const description = textOf(top.description)
      ?.replace(/\s+/g, " ")
      .slice(0, PART_DESCRIPTION_MAX_CHARS);
    list.push({
      name: (named ? textOf(top.name) : undefined) ?? fallback,
      ...(description === undefined ? {} : { description }),
    });
    // A skill's own hooks run while the agent uses it.
    if (isRecord(top.hooks)) addHooks(draft, top.hooks);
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
  draft.programs.push(...paths.filter((path) => /^bin\/[^/]+$/.test(path)));
  draft.options.push(...pluginOptions(manifest?.userConfig));

  const looked = [...folders].filter((folder) => folder !== "");
  if (
    hidden.some(
      (path) =>
        path === "" ||
        /^\.(?:mcp|lsp)\.json$|^SKILL\.md$|plugin\.json$/.test(path) ||
        looked.some((folder) => path === folder || inFolder(path, folder)),
    )
  ) {
    draft.complete = false;
  }
  return draft satisfies PluginContents;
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
  return { list, read } satisfies PluginFiles;
});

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
  for (const line of tree.stdout.split("\0")) {
    const [, mode, object, file] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(line) ?? [];
    if (mode === undefined || object === undefined || file === undefined) continue;
    const relative = folder === "" ? file : file.slice(folder.length + 1);
    // Links and other repositories have no contents here.
    if (mode.startsWith("100")) objects.set(relative, object);
    else links.push(relative);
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
  return yield* use({ list, read }, commit);
}, Effect.scoped);
