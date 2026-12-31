import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { McpServerConfig } from "@meshrouter/contracts/agentTools";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { makeMcpRegistry, type RegistryServer, registryMcpServer } from "./mcpRegistry.ts";

const isMcpServerConfig = Schema.is(McpServerConfig);
const server = (more: Partial<RegistryServer>): RegistryServer => ({
  name: "com.example/notes",
  remotes: [],
  packages: [],
  ...more,
});
const npm = { registryType: "npm", identifier: "@example/notes", version: "1.2.3" };
const convert = (more: Partial<RegistryServer>) => registryMcpServer(server(more), new Set());

describe("a registry server in MeshRouter's own form", () => {
  it.each([
    [
      "its own address",
      { remotes: [{ type: "streamable-http", url: "https://notes.example.com/mcp" }] },
      { type: "http", url: "https://notes.example.com/mcp", headers: [] },
    ],
    [
      "npm",
      { packages: [{ ...npm, transport: { type: "stdio" } }] },
      { type: "stdio", command: "npx", args: ["-y", "@example/notes@1.2.3"], env: [] },
    ],
    [
      "npm with arguments",
      {
        packages: [
          {
            ...npm,
            runtimeArguments: [{ type: "positional", value: "-y" }],
            packageArguments: [
              { type: "positional", value: "serve" },
              { type: "named", name: "--mode", default: "read" },
              { type: "named", name: "--extra", description: "Not needed" },
            ],
          },
        ],
      },
      {
        type: "stdio",
        command: "npx",
        args: ["-y", "@example/notes@1.2.3", "serve", "--mode", "read"],
        env: [],
      },
    ],
    [
      "pypi",
      { packages: [{ registryType: "pypi", identifier: "example-notes", version: "2.0" }] },
      { type: "stdio", command: "uvx", args: ["example-notes@2.0"], env: [] },
    ],
    [
      "nuget",
      { packages: [{ registryType: "nuget", identifier: "Example.Notes", version: "3.0.0" }] },
      { type: "stdio", command: "dnx", args: ["Example.Notes@3.0.0", "--yes"], env: [] },
    ],
    [
      "docker, which gets a variable by its name",
      {
        packages: [
          {
            registryType: "oci",
            identifier: "example.com/notes",
            version: "4.0",
            environmentVariables: [{ name: "NOTES_KEY", isRequired: true, isSecret: true }],
          },
        ],
      },
      {
        type: "stdio",
        command: "docker",
        args: ["run", "-i", "--rm", "-e", "NOTES_KEY", "example.com/notes:4.0"],
        env: [{ name: "NOTES_KEY", value: "", sensitive: true }],
      },
    ],
  ] as const)("%s", (_name, more, transport) => {
    const result = convert(more);
    assert.deepEqual(result.transport, transport);
    assert.isTrue(isMcpServerConfig({ enabled: true, transport: result.transport }));
  });

  it.each([
    [
      "an old connection type",
      { remotes: [{ type: "sse", url: "https://example.com/sse" }] },
      "sse",
    ],
    [
      "an address with parts to fill in",
      { remotes: [{ type: "streamable-http", url: "https://{team}.example.com/mcp" }] },
      "template",
    ],
    [
      "no encryption",
      { remotes: [{ type: "streamable-http", url: "http://example.com" }] },
      "package",
    ],
    ["another kind of package", { packages: [{ ...npm, registryType: "mcpb" }] }, "package"],
    [
      "a package from somewhere else",
      { packages: [{ ...npm, registryBaseUrl: "https://packages.example.com" }] },
      "package",
    ],
    ["a name that is an option", { packages: [{ ...npm, identifier: "--eval" }] }, "package"],
    ["a version that is an option", { packages: [{ ...npm, version: "--eval" }] }, "package"],
    [
      "a package with an address",
      { packages: [{ ...npm, transport: { type: "sse" } }] },
      "package",
    ],
    [
      "options for the program that starts it",
      {
        packages: [
          { ...npm, runtimeArguments: [{ type: "named", name: "--network", value: "host" }] },
        ],
      },
      "package",
    ],
    [
      "an argument only a person knows",
      { packages: [{ ...npm, packageArguments: [{ type: "positional", isRequired: true }] }] },
      "template",
    ],
    ["nothing at all", {}, "package"],
  ] as const)("says why it can't use %s", (_name, more, unsupported) => {
    const result = convert(more);
    assert.strictEqual(result.unsupported, unsupported);
    assert.isUndefined(result.transport);
  });

  it("leaves secrets and required values for the person, with the publisher's note", () => {
    const { transport, inputs } = convert({
      remotes: [
        {
          type: "streamable-http",
          url: "https://notes.example.com/mcp",
          headers: [
            {
              name: "Authorization",
              description: "Your key",
              value: "Bearer {key}",
              isRequired: true,
              isSecret: true,
            },
            { name: "X-Region", default: "north" },
            { name: "X-Team", isRequired: true },
            { name: "X-Trace", description: "Rarely needed" },
          ],
        },
      ],
      packages: [npm],
    });
    assert.deepEqual(transport, {
      type: "http",
      url: "https://notes.example.com/mcp",
      headers: [
        { name: "Authorization", value: "", sensitive: true },
        { name: "X-Region", value: "north", sensitive: false },
        { name: "X-Team", value: "", sensitive: false },
      ],
    });
    assert.deepEqual(inputs, [
      {
        name: "Authorization",
        description: "Your key (Bearer {key})",
        required: true,
        secret: true,
      },
      { name: "X-Region", required: false, secret: false },
      { name: "X-Team", required: true, secret: false },
      { name: "X-Trace", description: "Rarely needed", required: false, secret: false },
    ]);
  });

  it("suggests a name that is free and says something", () => {
    assert.strictEqual(convert({}).suggestedName, "notes");
    assert.strictEqual(convert({ name: "com.example/mcp" }).suggestedName, "example");
    assert.strictEqual(registryMcpServer(server({}), new Set(["notes"])).suggestedName, "notes-2");
  });
});

const listed = (name: string, more = {}, status = "active") => ({
  server: { name, description: "Made up", version: "1.0.0", ...more },
  _meta: {
    "io.modelcontextprotocol.registry/official": { status, updatedAt: "2026-12-01T00:00:00Z" },
  },
});

/** The registry over a stand-in for the network. */
const makeRegistry = Effect.fnUntraced(function* (
  answer: (url: URL) =>
    | {
        readonly status?: number;
        readonly headers?: Record<string, string>;
        readonly body?: unknown;
      }
    | undefined,
) {
  const asked: Array<string> = [];
  const http = HttpClient.make((request, url) => {
    asked.push(url.href);
    const found = answer(url);
    return found === undefined
      ? Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, description: "offline" }),
          }),
        )
      : Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(found.body ?? {}), {
              status: found.status ?? 200,
              headers: found.headers ?? {},
            }),
          ),
        );
  });
  const registry = yield* makeMcpRegistry(yield* Effect.scope).pipe(
    Effect.provideService(HttpClient.HttpClient, http),
  );
  return { registry, asked };
});
const layerRegistry = ServerConfig.layerTest(process.cwd(), {
  prefix: "meshrouter-registry-",
}).pipe(Layer.provideMerge(NodeServices.layer));

it.effect("searches names, best match first, and leaves withdrawn servers out", () =>
  Effect.gen(function* () {
    const { registry, asked } = yield* makeRegistry(() => ({
      body: {
        servers: [
          listed("io.github.somebody/better-notes-server"),
          listed("io.github.somebody/one", { title: "Notes for all" }),
          listed("io.github.somebody/two", { title: "Notes" }),
          listed("io.github.notes/mcp"),
          listed("io.github.somebody/notes"),
          listed("com.notes/mcp"),
          listed("io.github.somebody/gone", {}, "deleted"),
          "odd",
        ],
        metadata: { nextCursor: "more" },
      },
    }));
    const result = yield* registry.search({ query: " Notes " });
    assert.deepStrictEqual(
      result.items.map(({ id, name, publisher }) => [id, name, publisher]),
      [
        // Only the owner of notes.com can use this name.
        ["mcp:com.notes/mcp", "notes", "notes.com"],
        ["mcp:io.github.somebody/two", "Notes", "github.com/somebody"],
        ["mcp:io.github.notes/mcp", "notes", "github.com/notes"],
        ["mcp:io.github.somebody/notes", "notes", "github.com/somebody"],
        ["mcp:io.github.somebody/one", "Notes for all", "github.com/somebody"],
        [
          "mcp:io.github.somebody/better-notes-server",
          "better-notes-server",
          "github.com/somebody",
        ],
      ],
    );
    assert.strictEqual(result.nextCursor, "more");
    assert.deepStrictEqual(asked, [
      "https://registry.modelcontextprotocol.io/v0.1/servers?limit=100&version=latest&search=notes",
    ]);
    yield* registry.search({ query: "notes" });
    assert.strictEqual(asked.length, 1);
  }).pipe(Effect.scoped, Effect.provide(layerRegistry)),
);

it.effect("gives the kept answer while the registry can't be reached, also after a restart", () =>
  Effect.gen(function* () {
    const first = yield* makeRegistry(() => ({ body: { servers: [listed("com.example/notes")] } }));
    yield* first.registry.search({ query: "notes" });
    yield* first.registry.release;
    yield* TestClock.adjust("2 hours");

    const { registry } = yield* makeRegistry(() => undefined);
    const saved = yield* registry.search({ query: "notes" });
    assert.strictEqual(saved.state, "saved");
    assert.strictEqual(saved.items[0]?.id, "mcp:com.example/notes");
    assert.strictEqual((yield* registry.read("com.example/notes")).version, "1.0.0");
    const error = yield* registry.search({ query: "other" }).pipe(Effect.flip);
    assert.strictEqual(error.reason, "offline");
  }).pipe(Effect.scoped, Effect.provide(layerRegistry)),
);

it.effect("waits as long as the registry asks", () =>
  Effect.gen(function* () {
    let busy = true;
    const { registry, asked } = yield* makeRegistry(() =>
      busy ? { status: 429, headers: { "retry-after": "120" } } : { body: { servers: [] } },
    );
    yield* registry.search({ query: "notes" }).pipe(Effect.flip);
    busy = false;
    yield* TestClock.adjust("119 seconds");
    yield* registry.search({ query: "notes" }).pipe(Effect.flip);
    assert.strictEqual(asked.length, 1);
    yield* TestClock.adjust("2 seconds");
    assert.strictEqual((yield* registry.search({ query: "notes" })).state, "fresh");
  }).pipe(Effect.scoped, Effect.provide(layerRegistry)),
);

it.effect("says when a server is gone", () =>
  Effect.gen(function* () {
    const { registry, asked } = yield* makeRegistry(() => ({ status: 404 }));
    const error = yield* registry.read("com.example/notes").pipe(Effect.flip);
    assert.strictEqual(error.reason, "not-found");
    assert.deepStrictEqual(asked, [
      "https://registry.modelcontextprotocol.io/v0.1/servers/com.example%2Fnotes/versions/latest",
    ]);
  }).pipe(Effect.scoped, Effect.provide(layerRegistry)),
);
