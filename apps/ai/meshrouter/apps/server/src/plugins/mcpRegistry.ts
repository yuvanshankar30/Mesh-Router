/**
 * The open MCP registry: a search by name, and its servers turned into ones MeshRouter can save.
 * Answers are kept, so the page also works while the registry can't be reached.
 */
import {
  McpServerConfig,
  type McpServerTransport,
  type McpServerVariable,
  suggestMcpServerName,
} from "@meshrouter/contracts/agentTools";
import {
  type PluginItem,
  type PluginMcpServer,
  PluginsError,
  type PluginsRegistrySearchInput,
  type PluginsRegistrySearchResult,
} from "@meshrouter/contracts/plugins";
import { writeFileStringAtomically } from "@meshrouter/shared/atomicWrite";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { cappedFetch } from "./cappedFetch.ts";
import { repositoryLabel, shortDescription } from "./library.ts";
import { isRecord, parseJson, textOf } from "./pluginFiles.ts";

const REGISTRY = "https://registry.modelcontextprotocol.io/v0.1/servers";
const OFFICIAL_META = "io.modelcontextprotocol.registry/official";
const TIMEOUT = "8 seconds";
const MAX_ANSWER_BYTES = 2 * 1024 * 1024;
const FRESH_MS = 60 * 60_000;
const KEPT_ANSWERS = 50;
const WAIT_MS = 60_000;
const MAX_WAIT_MS = 60 * 60_000;

const RegistryServer = Schema.Struct({
  name: Schema.String,
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  repository: Schema.optionalKey(Schema.String),
  homepage: Schema.optionalKey(Schema.String),
  updatedAt: Schema.optionalKey(Schema.String),
  /** As the registry writes them. */
  remotes: Schema.Array(Schema.Unknown),
  packages: Schema.Array(Schema.Unknown),
});
export type RegistryServer = typeof RegistryServer.Type;

const Answer = Schema.Struct({
  key: Schema.String,
  at: Schema.Number,
  servers: Schema.Array(RegistryServer),
  next: Schema.optionalKey(Schema.String),
});
type Answer = typeof Answer.Type;

const SavedAnswers = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), answers: Schema.Array(Answer) }),
);
const decodeSaved = Schema.decodeEffect(SavedAnswers);
const encodeSaved = Schema.encodeEffect(SavedAnswers);
const isServerConfig = Schema.is(McpServerConfig);

const isoTime = (value: unknown) =>
  typeof value === "string"
    ? Option.getOrUndefined(Option.map(DateTime.make(value), DateTime.formatIso))
    : undefined;
const httpsUrl = (value: unknown) => {
  const text = textOf(value);
  return text !== undefined && /^https:\/\//i.test(text) && URL.canParse(text) ? text : undefined;
};

/** One entry of an answer. Withdrawn servers are left out. */
function readServer(value: unknown): RegistryServer | undefined {
  if (!isRecord(value) || !isRecord(value.server)) return undefined;
  const { server } = value;
  const meta = isRecord(value._meta) ? value._meta[OFFICIAL_META] : undefined;
  const official = isRecord(meta) ? meta : {};
  const name = textOf(server.name);
  if (name === undefined || official.status !== "active") return undefined;
  const title = textOf(server.title);
  const description = textOf(server.description);
  const version = textOf(server.version);
  const repository = isRecord(server.repository) ? httpsUrl(server.repository.url) : undefined;
  const homepage = httpsUrl(server.websiteUrl);
  const updatedAt = isoTime(official.updatedAt);
  return {
    name,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(version === undefined ? {} : { version }),
    ...(repository === undefined ? {} : { repository }),
    ...(homepage === undefined ? {} : { homepage }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    remotes: Array.isArray(server.remotes) ? server.remotes : [],
    packages: Array.isArray(server.packages) ? server.packages : [],
  };
}

const splitName = (name: string) => {
  const at = name.indexOf("/");
  return at < 1
    ? { publisher: undefined, last: name }
    : { publisher: name.slice(0, at), last: name.slice(at + 1) };
};

const GENERIC_NAME = /^(?:mcp|server|mcp-server)$/i;

/**
 * Who the registry proved the publisher to be: `com.example` owns the site example.com, and
 * `io.github.somebody` the GitHub account.
 */
const readPublisher = (publisher: string | undefined) => {
  if (publisher === undefined) return undefined;
  const parts = publisher.split(".");
  const github = /^io\.github\../i.test(publisher);
  const name = parts.at(-1)!;
  return {
    github,
    name: GENERIC_NAME.test(name) ? (parts.at(-2) ?? name) : name,
    label: github ? `github.com/${parts.slice(2).join(".")}` : parts.toReversed().join("."),
  };
};

/** "com.example/mcp" is better known by its publisher. */
const plainName = (name: string) => {
  const { publisher, last } = splitName(name);
  return (GENERIC_NAME.test(last) ? readPublisher(publisher)?.name : undefined) ?? last;
};

export function registryItem(server: RegistryServer): PluginItem {
  const publisher = readPublisher(splitName(server.name).publisher)?.label;
  const description = shortDescription(server.description);
  return {
    id: `mcp:${server.name}`,
    kind: "mcp",
    name: server.title ?? plainName(server.name),
    ...(description === undefined ? {} : { description }),
    ...(publisher === undefined ? {} : { publisher }),
    ...(server.repository === undefined ? {} : { repository: repositoryLabel(server.repository) }),
    agents: [],
    parts: ["mcp"],
    ...(server.updatedAt === undefined ? {} : { updatedAt: server.updatedAt }),
  };
}

/** The server of the site with this name, then others called so, then those that mention it. */
function rank(server: RegistryServer, query: string) {
  const { publisher, last } = splitName(server.name.toLowerCase());
  const from = readPublisher(publisher);
  const title = server.title?.toLowerCase();
  const own = from?.name === query || from?.label === query;
  // Anybody can have a GitHub account of any name.
  if (own && !from.github) return 0;
  if (own || last === query || title === query) return 1;
  return title?.startsWith(query) ? 2 : 3;
}

// ── Into MeshRouter's own form ───────────────────────────────────────

type Unsupported = NonNullable<PluginMcpServer["unsupported"]>;
type Input = PluginMcpServer["inputs"][number];
type Converted =
  | { readonly transport: McpServerTransport; readonly inputs: ReadonlyArray<Input> }
  | { readonly unsupported: Unsupported };

const isTemplate = (value: string) => /\{[^{}]*\}/.test(value);

/** Variables or headers: those to fill in, or with a value the publisher gives. */
function readVariables(value: unknown) {
  const variables: Array<McpServerVariable> = [];
  const inputs: Array<Input> = [];
  for (const variable of Array.isArray(value) ? value : []) {
    if (!isRecord(variable)) continue;
    const name = textOf(variable.name);
    if (name === undefined || /[\s=:]/.test(name) || variables.some((one) => one.name === name)) {
      continue;
    }
    const secret = variable.isSecret === true;
    const required = variable.isRequired === true;
    const given = textOf(variable.value) ?? textOf(variable.default);
    // "Bearer {key}" says how to write the value; it isn't one.
    const pattern = given !== undefined && isTemplate(given) ? given : undefined;
    const known = secret || pattern !== undefined ? undefined : given;
    const note = [textOf(variable.description), pattern && `(${pattern})`]
      .filter(Boolean)
      .join(" ");
    inputs.push({ name, ...(note === "" ? {} : { description: note }), required, secret });
    // An optional one without a value is only told about: saving it empty would set it to nothing.
    if (required || secret || known !== undefined) {
      variables.push({ name, value: known ?? "", sensitive: secret });
    }
  }
  return { variables, inputs };
}

function convertRemote(remote: Readonly<Record<string, unknown>>): Converted {
  const url = textOf(remote.url);
  if (url === undefined || isTemplate(url)) return { unsupported: "template" };
  if (httpsUrl(url) === undefined) return { unsupported: "package" };
  const { variables, inputs } = readVariables(remote.headers);
  return { transport: { type: "http", url, headers: variables }, inputs };
}

const PACKAGE_HOMES: Readonly<Record<string, RegExp>> = {
  npm: /^https:\/\/registry\.npmjs\.org\/?$/,
  pypi: /^https:\/\/pypi\.org(?:\/simple)?\/?$/,
  nuget: /^https:\/\/api\.nuget\.org(?:\/v3\/index\.json)?\/?$/,
  oci: /^https:\/\/(?:docker\.io|registry-1\.docker\.io|index\.docker\.io)\/?$/,
};
const PACKAGE_NAMES: Readonly<Record<string, RegExp>> = {
  npm: /^(?:@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*$/i,
  pypi: /^[a-z0-9][\w.-]*$/i,
  nuget: /^[a-z0-9][\w.-]*$/i,
  oci: /^[a-z0-9][\w.-]*(?::\d+)?(?:\/[a-z0-9][\w.-]*)*(?::[\w.-]+)?(?:@sha256:[0-9a-f]{64})?$/i,
};
const PACKAGE_VERSION = /^[a-z0-9][\w.+-]*$/i;

/** The words after the package's name, or undefined when one of them has to be typed in. */
function packageArguments(value: unknown) {
  const words: Array<string> = [];
  for (const argument of Array.isArray(value) ? value : []) {
    if (!isRecord(argument)) continue;
    const given = textOf(argument.value) ?? textOf(argument.default);
    if (given === undefined || isTemplate(given) || argument.isSecret === true) {
      if (argument.isRequired === true || (given !== undefined && argument.isSecret !== true)) {
        return undefined;
      }
      continue;
    }
    const name = argument.type === "named" ? textOf(argument.name) : undefined;
    if (name !== undefined) words.push(name);
    words.push(given);
  }
  return words;
}

function convertPackage(source: Readonly<Record<string, unknown>>): Converted {
  const kind = String(source.registryType);
  const home = textOf(source.registryBaseUrl);
  const identifier = textOf(source.identifier);
  const version = textOf(source.version);
  const transport = isRecord(source.transport) ? source.transport.type : undefined;
  const runtime = (Array.isArray(source.runtimeArguments) ? source.runtimeArguments : []).filter(
    // The commands below say these already.
    (one) =>
      !(
        isRecord(one) &&
        ["-y", "--yes", "-i", "--rm", "run"].includes(String(one.value ?? one.name))
      ),
  );
  if (
    identifier === undefined ||
    !PACKAGE_NAMES[kind]?.test(identifier) ||
    (home !== undefined && !PACKAGE_HOMES[kind]!.test(home)) ||
    (version !== undefined && !PACKAGE_VERSION.test(version)) ||
    (transport !== undefined && transport !== "stdio") ||
    runtime.length > 0
  ) {
    return { unsupported: "package" };
  }
  const words = packageArguments(source.packageArguments);
  if (words === undefined) return { unsupported: "template" };
  const { variables, inputs } = readVariables(source.environmentVariables);
  const at =
    version === undefined || version === "latest" ? identifier : `${identifier}@${version}`;
  const run = {
    npm: () => ({ command: "npx", args: ["-y", at] }),
    pypi: () => ({ command: "uvx", args: [at] }),
    nuget: () => ({ command: "dnx", args: [at, "--yes", ...(words.length > 0 ? ["--"] : [])] }),
    // The names only: Docker takes the values from its own environment, not from its arguments.
    oci: () => ({
      command: "docker",
      args: [
        "run",
        "-i",
        "--rm",
        ...variables.flatMap(({ name }) => ["-e", name]),
        /:[^/]*$/.test(identifier) || version === undefined
          ? identifier
          : `${identifier}:${version}`,
      ],
    }),
  }[kind]!();
  return {
    transport: {
      type: "stdio",
      command: run.command,
      args: [...run.args, ...words],
      env: variables,
    },
    inputs,
  };
}

/** The server as MeshRouter would save it: its own address before a program to run here. */
export function registryMcpServer(
  server: RegistryServer,
  taken: ReadonlySet<string>,
): PluginMcpServer {
  const suggestedName = suggestMcpServerName(plainName(server.name), taken);
  const remotes = server.remotes.filter(isRecord);
  const streaming = remotes.filter(({ type }) => type === "streamable-http").map(convertRemote);
  const packages = server.packages.filter(isRecord).map(convertPackage);
  const all = [...streaming, ...packages];
  for (const one of all) {
    if ("transport" in one && isServerConfig({ enabled: true, transport: one.transport })) {
      return { suggestedName, transport: one.transport, inputs: one.inputs };
    }
  }
  const unsupported =
    all.flatMap((one) => ("unsupported" in one ? [one.unsupported] : []))[0] ??
    (remotes.some(({ type }) => type === "sse") ? "sse" : "package");
  return { suggestedName, unsupported, inputs: [] };
}

/** The address a server is reached at, for its icon. */
export const registryAddress = (server: RegistryServer) =>
  server.remotes.flatMap((remote) => {
    const url = isRecord(remote) ? httpsUrl(remote.url) : undefined;
    return url === undefined || isTemplate(url) ? [] : [url];
  })[0];

// ── Asking it ────────────────────────────────────────────────────────

const unreachable = () =>
  new PluginsError({ reason: "offline", message: "The MCP registry can't be reached." });

const waitTime = (header: string | undefined, now: number) => {
  const seconds = Number(header);
  const until = header === undefined ? Number.NaN : Date.parse(header);
  const wait =
    header !== undefined && Number.isFinite(seconds)
      ? seconds * 1_000
      : Number.isFinite(until)
        ? until - now
        : WAIT_MS;
  return Math.min(Math.max(wait, 1_000), MAX_WAIT_MS);
};

export const makeMcpRegistry = Effect.fn("Plugins.makeMcpRegistry")(function* (scope: Scope.Scope) {
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(stateDir, "plugins", "registry.json");
  const writes = yield* Semaphore.make(1);
  /** Oldest first. Undefined until the page is used. */
  let answers: Map<string, Answer> | undefined;
  let waitUntil = 0;

  const load = Effect.suspend(() =>
    answers !== undefined
      ? Effect.succeed(answers)
      : fs.readFileString(file).pipe(
          Effect.flatMap(decodeSaved),
          Effect.map((saved) => saved.answers),
          Effect.orElseSucceed((): ReadonlyArray<Answer> => []),
          Effect.map((saved) => (answers ??= new Map(saved.map((answer) => [answer.key, answer])))),
        ),
  );
  let unsaved = false;
  const save = writes.withPermits(1)(
    Effect.suspend(() => {
      if (!unsaved || answers === undefined) return Effect.void;
      unsaved = false;
      return encodeSaved({ version: 1, answers: [...answers.values()] }).pipe(
        Effect.flatMap((contents) => writeFileStringAtomically({ filePath: file, contents })),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.catch(() => Effect.logWarning("The MCP registry's answers could not be saved.")),
      );
    }),
  );

  const ask = Effect.fnUntraced(function* (url: string) {
    const now = yield* Clock.currentTimeMillis;
    if (now < waitUntil) return yield* unreachable();
    const response = yield* cappedFetch({
      url,
      accept: "application/json",
      limit: MAX_ANSWER_BYTES,
      timeout: TIMEOUT,
    }).pipe(Effect.provideService(HttpClient.HttpClient, http), Effect.mapError(unreachable));
    if (response.status === 429) {
      waitUntil = now + waitTime(response.headers["retry-after"], now);
    }
    if (response.status === 404) return undefined;
    const body = parseJson(response.bytes?.toString("utf8"));
    if (response.status !== 200 || !isRecord(body)) return yield* unreachable();
    return body;
  });

  /** The kept answer while it is fresh, else a new one, else the kept one after all. */
  const answer = Effect.fnUntraced(function* (
    key: string,
    url: string,
    read: (body: Readonly<Record<string, unknown>> | undefined) => Omit<Answer, "key" | "at">,
  ) {
    const kept = (yield* load).get(key);
    const now = yield* Clock.currentTimeMillis;
    if (kept !== undefined && now >= kept.at && now - kept.at < FRESH_MS) {
      return { answer: kept, state: "fresh" as const };
    }
    return yield* ask(url).pipe(
      Effect.flatMap((body) =>
        Effect.gen(function* () {
          const fresh: Answer = { key, at: now, ...read(body) };
          const all = yield* load;
          all.delete(key);
          all.set(key, fresh);
          for (const oldest of all.keys()) {
            if (all.size <= KEPT_ANSWERS) break;
            all.delete(oldest);
          }
          unsaved = true;
          yield* save.pipe(Effect.forkIn(scope));
          return { answer: fresh, state: "fresh" as const };
        }),
      ),
      Effect.catch((error) =>
        kept === undefined
          ? Effect.fail(error)
          : Effect.succeed({ answer: kept, state: "saved" as const }),
      ),
    );
  });

  const search = Effect.fn("Plugins.registry.search")(function* (
    input: PluginsRegistrySearchInput,
  ) {
    const query = input.query.trim().toLowerCase().replace(/\s+/g, " ");
    // It looks in names only, and those have no spaces.
    const parameters = new URLSearchParams({
      limit: "100",
      version: "latest",
      search: query.replaceAll(" ", "-"),
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    });
    const { answer: found, state } = yield* answer(
      `search\n${query}\n${input.cursor ?? ""}`,
      `${REGISTRY}?${parameters}`,
      (body) => {
        const next = isRecord(body?.metadata) ? textOf(body.metadata.nextCursor) : undefined;
        return {
          servers: (Array.isArray(body?.servers) ? body.servers : []).flatMap(
            (one) => readServer(one) ?? [],
          ),
          ...(next === undefined || next.length > 1024 ? {} : { next }),
        };
      },
    );
    const result: PluginsRegistrySearchResult = {
      items: found.servers
        .filter(({ name }) => name.length <= 500)
        .toSorted((left, right) => rank(left, query) - rank(right, query))
        .map(registryItem),
      ...(found.next === undefined ? {} : { nextCursor: found.next }),
      state,
    };
    return result;
  });

  /** A server from any kept answer, without asking for it. */
  const known = Effect.fnUntraced(function* (name: string) {
    for (const { servers } of [...(yield* load).values()].toReversed()) {
      const server = servers.find((one) => one.name === name);
      if (server !== undefined) return server;
    }
    return undefined;
  });

  const read = Effect.fn("Plugins.registry.read")(function* (name: string) {
    const found = yield* answer(
      `server\n${name}`,
      `${REGISTRY}/${encodeURIComponent(name)}/versions/latest`,
      (body) => ({ servers: [readServer(body) ?? []].flat() }),
    ).pipe(
      Effect.map(({ answer: { servers } }) => servers[0]),
      Effect.catch((error) =>
        known(name).pipe(
          Effect.filterOrFail(
            (server) => server !== undefined,
            () => error,
          ),
        ),
      ),
    );
    if (found === undefined) {
      return yield* new PluginsError({
        reason: "not-found",
        message: "This server is not in the MCP registry any more.",
      });
    }
    return found;
  });

  return {
    search,
    read,
    known,
    /** Lets go of what is in memory; the file keeps it. */
    release: save.pipe(
      Effect.andThen(
        Effect.sync(() => {
          answers = undefined;
        }),
      ),
    ),
  };
});
