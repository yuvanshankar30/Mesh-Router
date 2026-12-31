// The server's side of API accounts: saving one, launching it, testing its key, and keeping the
// key out of everything a client or a log can see. The key and the provider are fake.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import { API_ACCOUNT_KEY_VARIABLE, type ApiHarness } from "@meshrouter/contracts/apiProvider";
import type { ManagedPolicyDocument } from "@meshrouter/contracts/managedPolicy";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ProviderInstanceId,
  type ResolvedProviderInstanceEnvironment,
} from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type { AnyProviderDriver, ProviderInstance } from "@meshrouter/provider-core/server/driver";
import * as SecretResolver from "@meshrouter/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the fake provider is a plain server.
import * as NodeHttp from "node:http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { makeProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ApiBridge from "./ApiBridge.ts";
import { savedApiAccountVariables } from "./apiAccountSettings.ts";
import * as ApiProviderCheck from "./ApiProviderCheck.ts";
import { makePrepareApiAccount, type PrepareApiAccount } from "./prepareApiAccount.ts";

const KEY = "sk-test-REALKEY-do-not-leak";
const TOKEN = "bridge-token-for-tests";
const ID = ProviderInstanceId.make("api-openrouter");

const json = (value: unknown) => JSON.stringify(value);

const layerSettings = (policy?: ManagedPolicyDocument) =>
  ServerSettings.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ManagedPolicy.layerTest(policy)),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), { prefix: "meshrouter-api-accounts-test-" }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const account = (
  overrides: Partial<ProviderInstanceConfig> = {},
  harness: ApiHarness = "claudeAgent",
): ProviderInstanceConfig => ({
  driver: ProviderDriverKind.make(harness),
  displayName: "OpenRouter",
  enabled: true,
  usageAccess: "allowed",
  apiProvider: {
    id: "openrouter",
    modelInfo: { "z-ai/glm-5.4": { contextWindow: 200_000, images: false } },
  },
  environment: [{ name: API_ACCOUNT_KEY_VARIABLE, value: KEY, sensitive: true }],
  config: { customModels: [{ slug: "z-ai/glm-5.4", name: "GLM 5.4" }, { slug: "other" }] },
  ...overrides,
});

const redactedKey = [
  { name: API_ACCOUNT_KEY_VARIABLE, value: "", sensitive: true, valueRedacted: true },
];

const save = (instance: ProviderInstanceConfig, operation: "create" | "upsert" = "upsert") =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return yield* settings.updateProviderInstance({ operation, instanceId: ID, instance });
  });

const savedKey = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const current = yield* settings.getSettings;
  return current.providerInstances[ID]?.environment?.find(
    (variable) => variable.name === API_ACCOUNT_KEY_VARIABLE,
  )?.value;
});

describe("a saved API account", () => {
  it.effect("keeps the key in the secret store and out of settings and client copies", () =>
    Effect.gen(function* () {
      const saved = yield* save(account(), "create");
      const client = ServerSettings.redactServerSettingsForClient(saved, {
        secretReferences: true,
      });
      assert.notInclude(json(client), KEY);
      assert.deepStrictEqual(client.providerInstances[ID]?.environment, redactedKey);

      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      assert.notInclude(yield* fileSystem.readFileString(config.settingsPath), KEY);
      assert.strictEqual(yield* savedKey, KEY);

      // A save that sends the marker back keeps it.
      yield* save(account({ environment: redactedKey, displayName: "Renamed" }));
      assert.strictEqual(yield* savedKey, KEY);
      // An app that predates API accounts drops `apiProvider`; it comes back.
      const { apiProvider: _apiProvider, ...old } = account({ environment: redactedKey });
      yield* save(old);
      const settings = yield* ServerSettings.ServerSettingsService;
      assert.strictEqual(
        (yield* settings.getSettings).providerInstances[ID]?.apiProvider?.id,
        "openrouter",
      );

      yield* settings.updateProviderInstance({ operation: "remove", instanceId: ID });
      const files = yield* fileSystem.readDirectory(config.secretsDir);
      for (const file of files) {
        const contents = yield* fileSystem.readFileString(`${config.secretsDir}/${file}`);
        assert.notInclude(contents, KEY);
      }
    }).pipe(Effect.provide(layerSettings())),
  );

  it.effect("forgets the key when the account points somewhere else", () =>
    Effect.gen(function* () {
      yield* save(
        account({ apiProvider: { id: "ollama", baseUrl: "http://localhost:11434/v1" } }),
        "create",
      );
      yield* save(
        account({
          apiProvider: { id: "ollama", baseUrl: "http://10.0.0.9:11434/v1" },
          environment: redactedKey,
        }),
      );
      assert.notStrictEqual(yield* savedKey, KEY);
      yield* save(account());
      yield* save(account({ apiProvider: { id: "deepseek" }, environment: redactedKey }));
      assert.notStrictEqual(yield* savedKey, KEY);
    }).pipe(Effect.provide(layerSettings())),
  );

  it.effect("decides the folder and launch settings itself", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const saved = yield* save(
        account(
          {
            environment: [
              { name: "ANTHROPIC_BASE_URL", value: "https://elsewhere.test", sensitive: false },
              { name: API_ACCOUNT_KEY_VARIABLE, value: KEY, sensitive: false },
            ],
            config: { homePath: "~/.codex", launchArgs: "--evil", setupMode: "managed" },
          },
          "codex",
        ),
        "create",
      );
      const stored = saved.providerInstances[ID]!;
      assert.deepStrictEqual(
        stored.environment?.map((variable) => [variable.name, variable.sensitive]),
        [[API_ACCOUNT_KEY_VARIABLE, true]],
      );
      assert.include(json(stored.config), `${config.stateDir}/api-accounts/api-openrouter`);
      assert.notInclude(json(stored.config), "--evil");
      assert.notInclude(json(stored.config), "managed");
    }).pipe(Effect.provide(layerSettings())),
  );

  it.effect("changes programs keeping the key and models, and nothing of the last one", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      yield* save(
        account({ config: { customModels: ["z-ai/glm-5.4"], effort: "high" } }),
        "create",
      );
      const key = yield* savedKey;

      // As a client sends it: the saved config still names the program being left.
      const { enabled: _unsaid, ...sent } = account(
        {
          environment: redactedKey,
          config: { customModels: ["z-ai/glm-5.4"], homePath: "/claude", launchArgs: "--x" },
        },
        "pi",
      );
      const toPi = yield* save(sent);
      const onPi = toPi.providerInstances[ID]!;
      assert.strictEqual(onPi.driver, "pi");
      assert.strictEqual(onPi.displayName, account({}).displayName);
      assert.deepStrictEqual(onPi.config, {
        customModels: ["z-ai/glm-5.4"],
        launchArgs: "",
      });
      // Pi is off until switched on, and an API account on it must not be.
      assert.strictEqual(onPi.enabled, true);
      assert.strictEqual(yield* savedKey, key);

      const back = yield* save(account({ environment: redactedKey, config: onPi.config }));
      const onClaude = back.providerInstances[ID]!;
      assert.strictEqual(onClaude.driver, "claudeAgent");
      assert.include(json(onClaude.config), `${config.stateDir}/api-accounts/${ID}`);
      assert.deepStrictEqual((onClaude.config as { customModels: unknown }).customModels, [
        "z-ai/glm-5.4",
      ]);
      assert.strictEqual(yield* savedKey, key);
    }).pipe(Effect.provide(layerSettings())),
  );

  it("can only be tested or changed by someone who manages providers", () => {
    assert.strictEqual(
      requiredScopeForRpcMethod("server.checkApiProvider"),
      AuthProvidersManageScope,
    );
  });
});

interface Launch {
  readonly environment: Record<string, string>;
  readonly config: Record<string, unknown>;
  readonly routes: ReadonlyArray<ApiBridge.ApiBridgeRoute>;
}

const inherited = {
  CLAUDE_CODE_USER_EMAIL: "person@example.test",
  CLAUDE_CONFIG_DIR: "/somewhere/claude",
  CODEX_HOME: "/somewhere/codex",
  ANTHROPIC_API_KEY: "own-anthropic-credential",
  OPENAI_API_KEY: "own-openai-credential",
  MESHROUTER_CODEX_LAUNCH_ARGS: "-c x=1",
  NO_PROXY: "corp.test",
  PATH: "/usr/bin",
};

const fakeBridge = (routes: Array<ApiBridge.ApiBridgeRoute>, failure?: string) =>
  ApiBridge.ApiBridge.of({
    register: (route) =>
      failure
        ? Effect.fail(new ApiBridge.ApiBridgeError({ detail: failure }))
        : Effect.sync(() => {
            routes.push(route);
            return { origin: "http://127.0.0.1:4111", token: Redacted.make(TOKEN) };
          }),
  });

const makePrepare = (
  routes: Array<ApiBridge.ApiBridgeRoute>,
  options: { readonly failure?: string; readonly allowedDrivers?: boolean } = {},
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stateDir = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "meshrouter-api-launch-",
    });
    return makePrepareApiAccount({
      bridge: fakeBridge(routes, options.failure),
      fileSystem,
      path,
      stateDir,
      inheritedEnvironment: inherited,
      managedPolicy: options.allowedDrivers
        ? ({ limits: { providers: { allowedDrivers: ["codex"] } } } as never)
        : undefined,
    });
  });

const launch = (instance: ProviderInstanceConfig) =>
  Effect.gen(function* () {
    const routes: Array<ApiBridge.ApiBridgeRoute> = [];
    const prepare = yield* makePrepare(routes);
    const prepared = yield* prepare({
      instanceId: ID,
      entry: instance,
      environment: instance.environment as ResolvedProviderInstanceEnvironment,
      config: instance.config,
    });
    return {
      environment: Object.fromEntries(
        prepared.environment.map((variable) => [variable.name, variable.value]),
      ),
      config: prepared.config as Record<string, unknown>,
      routes,
    } satisfies Launch;
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("launching an API account", () => {
  it.effect("points Claude Code at the bridge and hides the person's own credentials", () =>
    Effect.gen(function* () {
      const { environment, config, routes } = yield* launch(account());
      assert.deepStrictEqual(environment, {
        CLAUDE_CODE_USER_EMAIL: "",
        MESHROUTER_API_ACCOUNT: "1",
        ANTHROPIC_API_KEY: "",
        OPENAI_API_KEY: "",
        MESHROUTER_CODEX_LAUNCH_ARGS: "",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:4111",
        ANTHROPIC_AUTH_TOKEN: TOKEN,
        ANTHROPIC_MODEL: "z-ai/glm-5.4",
        ANTHROPIC_DEFAULT_OPUS_MODEL: "z-ai/glm-5.4",
        ANTHROPIC_DEFAULT_SONNET_MODEL: "z-ai/glm-5.4",
        ANTHROPIC_DEFAULT_FABLE_MODEL: "z-ai/glm-5.4",
        ANTHROPIC_DEFAULT_HAIKU_MODEL: "z-ai/glm-5.4",
        CLAUDE_CODE_SUBAGENT_MODEL: "z-ai/glm-5.4",
        CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        DISABLE_TELEMETRY: "1",
        CLAUDE_CODE_ATTRIBUTION_HEADER: "0",
        CLAUDE_CODE_MAX_CONTEXT_TOKENS: "200000",
        NO_PROXY: "corp.test,127.0.0.1,localhost",
        no_proxy: "corp.test,127.0.0.1,localhost",
      });
      assert.strictEqual(config.launchArgs, "--disallowedTools WebSearch");
      assert.include(String(config.homePath), "api-accounts/api-openrouter");
      assert.notInclude(json([environment, config]), KEY);
      assert.strictEqual(Redacted.value(routes[0]!.apiKey), KEY);
      assert.notInclude(json(routes), KEY);
    }),
  );

  it.effect("points Codex at the bridge without writing a config file", () =>
    Effect.gen(function* () {
      const { environment, config } = yield* launch(account({}, "codex"));
      assert.strictEqual(environment.MESHROUTER_BRIDGE_TOKEN, TOKEN);
      for (const name of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "MESHROUTER_CODEX_LAUNCH_ARGS"]) {
        assert.strictEqual(environment[name], "");
      }
      assert.notProperty(environment, "CODEX_HOME");
      assert.notProperty(environment, "PATH");
      const args = String(config.launchArgs);
      assert.include(args, String.raw`-c "model_provider=\"meshrouter\""`);
      assert.include(args, String.raw`base_url=\"http://127.0.0.1:4111/v1\"`);
      assert.include(args, "model_context_window=200000");
      assert.include(args, "features.plugins=false");
      assert.notInclude(args, TOKEN);
      assert.notInclude(json([environment, config]), KEY);
      assert.strictEqual(config.setupMode, "existing");
    }),
  );

  it.effect("gives Pi a private folder of its own, with no key in any file", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const prepare = yield* makePrepare([]);
      const windows = (yield* HostProcess.Platform) === "win32";
      const run = Effect.fn(function* (instance: ProviderInstanceConfig) {
        const prepared = yield* prepare({
          instanceId: ID,
          entry: instance,
          environment: instance.environment as ResolvedProviderInstanceEnvironment,
          config: instance.config,
        });
        const environment = Object.fromEntries(
          prepared.environment.map((variable) => [variable.name, variable.value]),
        );
        const folder = environment.PI_CODING_AGENT_DIR!;
        const files = yield* Effect.forEach(["models.json", "settings.json"], (name) =>
          Effect.gen(function* () {
            const file = path.join(folder, name);
            const { mode } = yield* fileSystem.stat(file);
            if (!windows) assert.strictEqual(mode & 0o777, 0o600, name);
            const text = yield* fileSystem.readFileString(file);
            assert.notInclude(text, KEY, name);
            assert.notInclude(text, TOKEN, name);
            return text;
          }),
        );
        return { environment, config: prepared.config, models: files[0]!, settings: files[1]! };
      });

      const first = yield* run(account({}, "pi"));
      assert.strictEqual(first.environment.MESHROUTER_BRIDGE_TOKEN, TOKEN);
      assert.strictEqual(first.environment.PI_OFFLINE, "1");
      assert.strictEqual(first.environment.OPENAI_API_KEY, "");
      assert.notInclude(json([first.environment, first.config]), KEY);
      assert.include(first.models, "z-ai/glm-5.4");
      assert.include(first.settings, '"defaultProjectTrust":"never"');

      const edited = account(
        { config: { customModels: [{ slug: "other", name: "Other" }] } },
        "pi",
      );
      const second = yield* run(edited);
      assert.include(second.models, '"other"');
      assert.notInclude(second.models, "z-ai/glm-5.4");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves Claude Code's files alone when the account moves to Pi", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const prepare = yield* makePrepare([]);
      const start = (instance: ProviderInstanceConfig) =>
        prepare({
          instanceId: ID,
          entry: instance,
          environment: instance.environment as ResolvedProviderInstanceEnvironment,
          config: instance.config,
        });
      const onClaude = yield* start(account());
      const home = (onClaude.config as { readonly homePath: string }).homePath;
      const settings = path.join(home, "settings.json");
      yield* fileSystem.writeFileString(settings, '{"permissions":{"deny":["Bash(rm *)"]}}');

      const onPi = yield* start(account({}, "pi"));
      assert.include(yield* fileSystem.readFileString(settings), "Bash(rm *)");
      const folder = onPi.environment.find(({ name }) => name === "PI_CODING_AGENT_DIR")?.value;
      assert.notStrictEqual(folder, home);
      // Reading its chats later has to find the same folder from the saved entry.
      const stateDir = path.dirname(path.dirname(home));
      assert.deepInclude(savedApiAccountVariables(path, stateDir, ID, account({}, "pi")), {
        PI_CODING_AGENT_DIR: folder,
      });
      assert.deepStrictEqual(savedApiAccountVariables(path, stateDir, ID, account()), {});
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("names the account in its messages and bridge routes", () =>
    Effect.gen(function* () {
      const routes: Array<ApiBridge.ApiBridgeRoute> = [];
      const prepare = yield* makePrepare(routes);
      const named = account({ displayName: "Office", environment: [] });
      const failure = yield* Effect.flip(
        prepare({ instanceId: ID, entry: named, environment: [], config: named.config }),
      );
      assert.strictEqual(failure.detail, "Add an API key for Office.");
      const { displayName: _displayName, ...unnamed } = account({ environment: [] });
      const fallback = yield* Effect.flip(
        prepare({ instanceId: ID, entry: unnamed, environment: [], config: unnamed.config }),
      );
      assert.strictEqual(fallback.detail, "Add an API key for OpenRouter.");
      const { routes: registered } = yield* launch(account({ displayName: "Office" }));
      assert.strictEqual(registered[0]!.accountName, "Office");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("shows an account that can't start as unavailable, and never passes on the key", () =>
    Effect.gen(function* () {
      const logs: Array<string> = [];
      const capture = Logger.make(({ message, cause }) => {
        logs.push(`${json(message)} ${String(cause)}`);
      });
      const created: Array<unknown> = [];
      const driver: AnyProviderDriver = {
        driverKind: ProviderDriverKind.make("claudeAgent"),
        metadata: { displayName: "Fake" },
        configSchema: Schema.Unknown,
        defaultConfig: () => ({}),
        create: (input) =>
          Effect.sync(() => {
            created.push({ environment: input.environment, config: input.config });
            return {
              instanceId: input.instanceId,
              driverKind: ProviderDriverKind.make("claudeAgent"),
              enabled: input.enabled,
              auth: {},
              snapshot: {
                getSnapshot: Effect.succeed({
                  instanceId: input.instanceId,
                  driver: "claudeAgent",
                  status: "ready",
                  checkedAt: "2026-01-01T00:00:00.000Z",
                  auth: { status: "unknown" },
                  setup: { canAuthenticate: true, canInstall: true },
                  models: [{ slug: "built-in", name: "Built in", isCustom: false }],
                } as unknown as ServerProvider),
                refresh: Effect.never,
                streamChanges: Stream.empty,
              },
            } as unknown as ProviderInstance;
          }),
      };
      const build = (prepareApiAccount: PrepareApiAccount) =>
        makeProviderInstanceRegistry({
          drivers: [driver],
          configMap: { [ID]: account() } satisfies ProviderInstanceConfigMap,
          prepareApiAccount,
        }).pipe(
          Effect.provideService(SecretResolver.SecretResolver, {
            label: (provider) => Effect.succeed(provider),
            read: (references) => Effect.succeed(references.map(() => undefined)),
            invalidate: () => Effect.void,
          }),
          Effect.provide(Logger.layer([capture])),
        );

      const routes: Array<ApiBridge.ApiBridgeRoute> = [];
      const working = yield* build(yield* makePrepare(routes));
      const instance = (yield* working.registry.getInstance(ID))!;
      const snapshot = yield* instance.snapshot.getSnapshot;
      assert.deepStrictEqual(snapshot.apiProvider, { id: "openrouter", name: "OpenRouter" });
      assert.deepStrictEqual(
        snapshot.models.map((model) => [model.slug, model.isDefault === true]),
        [
          ["z-ai/glm-5.4", true],
          ["other", false],
        ],
      );
      assert.strictEqual(snapshot.auth.status, "authenticated");
      // Its program is set up on that program's own account.
      assert.deepStrictEqual(snapshot.setup, { canAuthenticate: false, canInstall: false });
      assert.isUndefined(instance.auth);
      assert.notInclude(json([created, snapshot]), KEY);
      assert.strictEqual(routes[0]!.accountName, "OpenRouter");
      yield* working.mutator.reconcile({ [ID]: account({ displayName: "Renamed" }) });
      assert.strictEqual(routes[0]!.accountName, "Renamed");

      for (const options of [{ failure: "The bridge is down." }, { allowedDrivers: true }]) {
        const failing = yield* build(yield* makePrepare([], options));
        const [unavailable] = yield* failing.registry.listUnavailable;
        assert.strictEqual(unavailable?.apiProvider?.id, "openrouter");
        assert.isString(unavailable?.unavailableReason);
        assert.notInclude(json(unavailable), KEY);
      }
      assert.strictEqual(created.length, 1);
      assert.notInclude(logs.join("\n"), KEY);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
}

/** A provider on 127.0.0.1 that answers what the test says. */
const fakeProvider = (
  respond: (
    request: Seen,
  ) => { status: number; body?: string; location?: string } | "hang" | "drop",
) =>
  Effect.acquireRelease(
    Effect.callback<{ url: string; seen: Array<Seen>; server: NodeHttp.Server }>((resume) => {
      const seen: Array<Seen> = [];
      const server = NodeHttp.createServer((request, response) => {
        const entry = { method: request.method!, url: request.url!, headers: request.headers };
        seen.push(entry);
        const answer = respond(entry);
        if (answer === "hang") return;
        if (answer === "drop") {
          request.socket.destroy();
          return;
        }
        response.writeHead(answer.status, answer.location ? { location: answer.location } : {});
        response.end(answer.body ?? "");
      });
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as { port: number };
        resume(Effect.succeed({ url: `http://127.0.0.1:${port}/v1`, seen, server }));
      });
    }),
    ({ server }) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );

const layerCheck = (policy?: ManagedPolicyDocument) =>
  ApiProviderCheck.layer.pipe(
    Layer.provideMerge(layerSettings(policy)),
    Layer.provide(FetchHttpClient.layer),
  );

const checkCustom = (baseUrl: string, apiKey = KEY) =>
  Effect.gen(function* () {
    const check = yield* ApiProviderCheck.ApiProviderCheck;
    return yield* check.check({
      type: "new",
      providerId: "custom-openai",
      harness: "codex",
      apiKey,
      baseUrl,
    });
  });

const list = json({
  data: [
    { id: "good-model", name: "Good", context_length: 64_000, supported_parameters: ["tools"] },
    { id: "no-tools", supported_parameters: ["temperature"] },
    { id: "text-embedding-1" },
  ],
});

describe("testing a key", () => {
  it.effect("lists the models that can run an agent, sending the key only as a header", () =>
    Effect.gen(function* () {
      const provider = yield* fakeProvider((request) =>
        request.headers.authorization ? { status: 200, body: list } : { status: 401 },
      );
      const result = yield* checkCustom(provider.url);
      assert.deepStrictEqual(result, {
        models: [{ id: "good-model", name: "Good", contextWindow: 64_000, tools: true }],
        keyChecked: true,
      });
      assert.strictEqual(provider.seen.length, 2);
      assert.strictEqual(provider.seen[0]!.url, "/v1/models");
      assert.strictEqual(provider.seen[0]!.headers.authorization, `Bearer ${KEY}`);
      assert.isUndefined(provider.seen[0]!.headers.traceparent);
      assert.strictEqual(provider.seen[1]!.url, "/v1/models");
      assert.isUndefined(provider.seen[1]!.headers.authorization);
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect.each([200, 404, 429, 500, 503] as const)(
    "does not claim the key works when its own server answers %i without it",
    (status) =>
      Effect.gen(function* () {
        const provider = yield* fakeProvider((request) =>
          request.headers.authorization ? { status: 200, body: list } : { status },
        );
        const result = yield* checkCustom(provider.url);
        assert.deepStrictEqual(result, {
          models: [{ id: "good-model", name: "Good", contextWindow: 64_000, tools: true }],
          keyChecked: false,
        });
        assert.strictEqual(provider.seen.length, 2);
        assert.isUndefined(provider.seen[1]!.headers.authorization);
      }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect("keeps the models when the repeat list request loses its connection", () =>
    Effect.gen(function* () {
      const provider = yield* fakeProvider((request) =>
        request.headers.authorization ? { status: 200, body: list } : "drop",
      );
      const result = yield* checkCustom(provider.url);
      assert.deepStrictEqual(result, {
        models: [{ id: "good-model", name: "Good", contextWindow: 64_000, tools: true }],
        keyChecked: false,
      });
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect("keeps the models when the repeat list request does not answer", () =>
    Effect.gen(function* () {
      let arrived = () => {};
      const received = new Promise<void>((resolve) => {
        arrived = resolve;
      });
      const provider = yield* fakeProvider((request) => {
        if (request.headers.authorization) return { status: 200, body: list };
        arrived();
        return "hang";
      });
      const check = yield* checkCustom(provider.url).pipe(Effect.forkScoped);
      yield* Effect.promise(() => received);
      yield* TestClock.adjust("5 seconds");
      const result = yield* Fiber.join(check);
      assert.deepStrictEqual(result, {
        models: [{ id: "good-model", name: "Good", contextWindow: 64_000, tools: true }],
        keyChecked: false,
      });
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect("reads what each provider's list says about a model", () =>
    Effect.gen(function* () {
      const body = json({
        data: [
          { id: "vllm", max_model_len: 65_536 },
          {
            id: "zen",
            type: "chat",
            limit: { context: 1_000_000 },
            modalities: { input: ["text", "image"] },
            capabilities: { tools: { supported: true } },
          },
          {
            id: "zen-no-tools",
            limit: { context: 1_000 },
            capabilities: { tools: { supported: false } },
          },
          { id: "novita", model_type: "chat", context_size: 40_960, input_modalities: ["text"] },
          { id: "novita-voice", model_type: "speech" },
          { id: "deepinfra", metadata: { context_length: 40_960, tags: ["chat"] } },
          { id: "deepinfra-painter", metadata: { tags: ["text-to-picture"] } },
          { id: "deepinfra-untagged", metadata: null },
        ],
      });
      const provider = yield* fakeProvider(() => ({ status: 200, body }));
      const { models } = yield* checkCustom(provider.url);
      assert.deepStrictEqual(models, [
        { id: "vllm", name: "vllm", contextWindow: 65_536 },
        { id: "zen", name: "zen", contextWindow: 1_000_000, images: true, tools: true },
        { id: "novita", name: "novita", contextWindow: 40_960, images: false },
        { id: "deepinfra", name: "deepinfra", contextWindow: 40_960 },
        { id: "deepinfra-untagged", name: "deepinfra-untagged" },
      ]);
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect.each([
    [401, "nope", "badKey"],
    [403, "nope", "badKey"],
    [400, "API key not valid", "badKey"],
    [200, '{"success":false,"msg":"token expired"}', "badKey"],
    [429, "", "rateLimited"],
    [503, "", "unreachable"],
  ] as const)("says what %i means without repeating the provider", ([status, body, reason]) =>
    Effect.gen(function* () {
      const provider = yield* fakeProvider(() => ({ status, body: `${body} ${KEY}` }));
      const failing = body.startsWith("{")
        ? yield* fakeProvider(() => ({ status, body }))
        : provider;
      const error = yield* Effect.flip(checkCustom(failing.url));
      assert.strictEqual(error.reason, reason);
      assert.notInclude(json(error), KEY);
      assert.notInclude(error.detail, "nope");
      assert.notInclude(error.detail, "token expired");
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect("treats a server of one's own without a model list as usable", () =>
    Effect.gen(function* () {
      const provider = yield* fakeProvider(() => ({ status: 404 }));
      assert.deepStrictEqual(yield* checkCustom(provider.url, ""), {
        models: [],
        keyChecked: false,
      });
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect("follows no redirect and reads no more than 8 MB", () =>
    Effect.gen(function* () {
      const other = yield* fakeProvider(() => ({ status: 200, body: list }));
      const redirecting = yield* fakeProvider(() => ({
        status: 307,
        location: `${other.url}/models`,
      }));
      assert.strictEqual((yield* Effect.flip(checkCustom(redirecting.url))).reason, "unreachable");
      assert.strictEqual(other.seen.length, 0);

      const huge = yield* fakeProvider(() => ({
        status: 200,
        body: " ".repeat(9 * 1024 * 1024),
      }));
      assert.strictEqual((yield* Effect.flip(checkCustom(huge.url))).reason, "badReply");

      const many = yield* fakeProvider(() => ({
        status: 200,
        body: json({ data: Array.from({ length: 2500 }, (_, index) => ({ id: `m${index}` })) }),
      }));
      assert.strictEqual((yield* checkCustom(many.url)).models.length, 2000);
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect("gives up after 20 seconds", () =>
    Effect.gen(function* () {
      let arrived = () => {};
      const received = new Promise<void>((resolve) => {
        arrived = resolve;
      });
      const silent = yield* fakeProvider(() => {
        arrived();
        return "hang";
      });
      const check = yield* Effect.flip(checkCustom(silent.url)).pipe(Effect.forkScoped);
      yield* Effect.promise(() => received);
      yield* TestClock.adjust("20 seconds");
      assert.strictEqual((yield* Fiber.join(check)).reason, "timeout");
    }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );

  it.effect.each(["codex", "pi"] as const)(
    "tests a saved %s account only against its saved address",
    (harness) =>
      Effect.gen(function* () {
        const provider = yield* fakeProvider(() => ({ status: 200, body: list }));
        yield* save(
          account({ apiProvider: { id: "custom-openai", baseUrl: provider.url } }, harness),
          "create",
        );
        const check = yield* ApiProviderCheck.ApiProviderCheck;
        const result = yield* check.check({ type: "saved", instanceId: ID });
        assert.strictEqual(result.models.length, 1);
        assert.strictEqual(provider.seen[0]!.headers.authorization, `Bearer ${KEY}`);

        const missing = yield* Effect.flip(
          check.check({ type: "saved", instanceId: ProviderInstanceId.make("claudeAgent") }),
        );
        assert.strictEqual(missing.reason, "notFound");
        const noKey = yield* Effect.flip(
          check.check({
            type: "new",
            providerId: "openrouter",
            harness: "codex",
            apiKey: "",
          }),
        );
        assert.strictEqual(noKey.reason, "missingKey");
      }).pipe(Effect.scoped, Effect.provide(layerCheck())),
  );
});
