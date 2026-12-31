// oxlint-disable effecttsgo/global-fetch-in-effect -- the test is a plain HTTP client of the listener.
import { assert, describe, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@meshrouter/contracts/providerInstance";
import { type ApiHarness, resolveApiProviderEndpoint } from "@meshrouter/shared/apiProviders";
import type { ServerProvider } from "@meshrouter/contracts/server";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { compileClaudeModelSelection } from "../../claudeModelOptions.ts";
import { validateModelOptions } from "../../mcp/OrchestratorMcpService.ts";
import { BUNDLED_CLAUDE_MODEL_CATALOG } from "../../provider/ClaudeModelCatalog.ts";
import { apiAccountModels } from "../apiAccountSnapshot.ts";
import { make } from "./ApiBridgeLive.ts";
import {
  FAKE_KEY,
  type FakeHandler,
  replyChat,
  replyEvents,
  replyJson,
  startFakeProvider,
  textReply,
} from "./testing/fakeProvider.ts";

const setup = Effect.fn(function* (
  harness: ApiHarness,
  ref: { readonly id: string; readonly baseUrl?: string },
  handler: FakeHandler,
) {
  const fake = yield* Effect.acquireRelease(
    Effect.promise(() => startFakeProvider(handler)),
    (server) => Effect.promise(server.close),
  );
  // The address decides the request's shape; the request itself goes to the fake.
  const resolved = resolveApiProviderEndpoint({ baseUrl: fake.url, ...ref }, harness);
  if (!resolved.ok) throw new Error(resolved.problem);
  const bridge = yield* make();
  const address = yield* bridge.register({
    instanceId: ProviderInstanceId.make("api-effort"),
    accountName: "Test",
    endpoint: { ...resolved.endpoint, baseUrl: fake.url },
    apiKey: Redacted.make(FAKE_KEY),
    models: [{ slug: "first-model" }],
  });
  const path = harness === "codex" ? "/v1/responses" : "/v1/messages";
  const send = (effort?: string) =>
    Effect.promise(async () => {
      const reply = await fetch(`${address.origin}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${Redacted.value(address.token)}` },
        // What Claude Code and Codex send; Codex sends an empty object for no level.
        body: JSON.stringify(
          harness === "codex"
            ? {
                model: "first-model",
                stream: true,
                reasoning: effort ? { effort } : {},
                input: [{ type: "message", role: "user", content: "go" }],
              }
            : {
                model: "first-model",
                max_tokens: 100,
                stream: true,
                ...(effort ? { output_config: { effort } } : {}),
                messages: [{ role: "user", content: "go" }],
              },
        ),
      });
      return { status: reply.status, text: await reply.text() };
    });
  return { fake, send };
});

const chat: FakeHandler = (_, response) => replyChat(response, textReply("ok"));

describe.each(["claudeAgent", "codex"] as const)("effort under %s", (harness) => {
  it.live.each([
    { ref: { id: "custom-openai" }, sent: { reasoning_effort: "low" } },
    { ref: { id: "openrouter-like" }, sent: { reasoning: { effort: "low" } } },
  ])("reaches a chat provider", ({ ref, sent }) =>
    Effect.gen(function* () {
      // OpenRouter runs Claude Code directly, so the object shape is tested through Vercel.
      const vercel = { id: "custom-openai", baseUrl: "https://ai-gateway.vercel.sh/v1" };
      const { send, fake } = yield* setup(
        harness,
        ref.id === "openrouter-like" ? vercel : ref,
        chat,
      );
      yield* send("low");
      yield* send();
      yield* send("default");
      assert.deepInclude(fake.requests[0]!.body, sent);
      for (const request of fake.requests.slice(1)) {
        assert.notProperty(request.body, "reasoning_effort");
        assert.notProperty(request.body, "reasoning");
      }
      assert.lengthOf(fake.requests, 3);
    }),
  );

  it.live("sends a refused level once more without it, and remembers", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup(harness, { id: "custom-openai" }, (request, response) =>
        "reasoning_effort" in request.body
          ? replyJson(response, { error: { message: "Unknown field: reasoning_effort" } }, 422)
          : chat(request, response, 0),
      );
      assert.include((yield* send("high")).text, "ok");
      yield* send("high");
      assert.deepStrictEqual(
        fake.requests.map((request) => "reasoning_effort" in request.body),
        [true, false, false],
      );
    }),
  );

  it.live("leaves another error alone", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup(harness, { id: "custom-openai" }, (_, response) =>
        replyJson(response, { error: { message: "No such model." } }, 400),
      );
      assert.include((yield* send("high")).text, "No such model.");
      assert.lengthOf(fake.requests, 1);
    }),
  );
});

const messagesReply: FakeHandler = (_, response) =>
  replyEvents(response, [{ type: "message_stop" }]);
const responsesReply: FakeHandler = (_, response) =>
  replyEvents(response, [{ type: "response.completed" }]);

describe("effort to a provider with the program's own format", () => {
  it.live("keeps the level for an Anthropic address and retries a refusal", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup(
        "claudeAgent",
        { id: "custom-anthropic" },
        (request, response) =>
          "output_config" in request.body
            ? replyJson(response, { error: { message: "output_config: not permitted" } }, 400)
            : messagesReply(request, response, 0),
      );
      assert.strictEqual((yield* send("medium")).status, 200);
      yield* send("medium");
      assert.deepStrictEqual(
        fake.requests.map((request) => request.body.output_config),
        [{ effort: "medium" }, undefined, undefined],
      );
    }),
  );

  it.live("drops Codex's word for Default before OpenAI", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("codex", { id: "openai" }, responsesReply);
      yield* send("default");
      yield* send("high");
      assert.deepStrictEqual(
        fake.requests.map((request) => request.body.reasoning),
        [undefined, { effort: "high" }],
      );
    }),
  );
});

describe("Pi's word for Default to Anthropic", () => {
  it.live.each([
    { harness: "pi" as const, sent: undefined },
    // Claude Code means it when it turns thinking off.
    { harness: "claudeAgent" as const, sent: { type: "disabled" } },
  ])("from $harness", ({ harness, sent }) =>
    Effect.gen(function* () {
      const fake = yield* Effect.acquireRelease(
        Effect.promise(() => startFakeProvider(messagesReply)),
        (server) => Effect.promise(server.close),
      );
      const resolved = resolveApiProviderEndpoint({ id: "anthropic" }, harness);
      if (!resolved.ok) throw new Error(resolved.problem);
      const bridge = yield* make();
      const address = yield* bridge.register({
        instanceId: ProviderInstanceId.make("api-effort"),
        accountName: "Test",
        endpoint: { ...resolved.endpoint, baseUrl: fake.url },
        apiKey: Redacted.make(FAKE_KEY),
        models: [{ slug: "first-model" }],
      });
      yield* Effect.promise(async () => {
        const reply = await fetch(`${address.origin}/v1/messages`, {
          method: "POST",
          headers: { "x-api-key": Redacted.value(address.token) },
          body: JSON.stringify({
            model: "first-model",
            max_tokens: 100,
            stream: true,
            thinking: { type: "disabled" },
            messages: [{ role: "user", content: "go" }],
          }),
        });
        await reply.text();
      });
      assert.deepStrictEqual(fake.requests[0]!.body.thinking, sent);
    }),
  );
});

describe("the effort control of an API account", () => {
  const entry = (driver: ApiHarness, id: string): ProviderInstanceConfig => ({
    driver: ProviderDriverKind.make(driver),
    apiProvider: { id },
    config: { customModels: [{ slug: "glm-5.4", name: "GLM" }] },
  });
  it.effect("lets a helper be delegated with a level it offers, and no other", () =>
    Effect.gen(function* () {
      const account = {
        instanceId: ProviderInstanceId.make("api-effort"),
        driver: ProviderDriverKind.make("claudeAgent"),
        models: apiAccountModels(entry("claudeAgent", "custom-openai")),
      } as unknown as ServerProvider;
      const check = (value: string) =>
        validateModelOptions(account, "glm-5.4", [{ id: "effort", value }]);
      assert.deepStrictEqual(yield* check("high"), [{ id: "effort", value: "high" }]);
      assert.include((yield* Effect.flip(check("max"))).message, "must be one of");
    }),
  );

  const descriptor = (driver: ApiHarness, id: string) => {
    const found = apiAccountModels(entry(driver, id))[0]!.capabilities!.optionDescriptors![0]!;
    assert.strictEqual(found.type, "select");
    // A badge on the option already named Default would read "Default Default".
    assert.isTrue(found.type === "select" && found.options.every((option) => !option.isDefault));
    return found.type === "select"
      ? { id: found.id, options: found.options.map((option) => option.id) }
      : undefined;
  };

  it("offers Default first, under each program's own option id", () => {
    assert.deepStrictEqual(descriptor("claudeAgent", "custom-openai"), {
      id: "effort",
      options: ["default", "low", "medium", "high"],
    });
    assert.deepStrictEqual(descriptor("codex", "custom-openai"), {
      id: "reasoningEffort",
      options: ["default", "low", "medium", "high"],
    });
    assert.deepStrictEqual(descriptor("pi", "custom-openai"), {
      id: "thinking",
      options: ["default", "low", "medium", "high"],
    });
  });

  it("tells Claude Code to send no level until one is picked", () => {
    const catalog = { ...BUNDLED_CLAUDE_MODEL_CATALOG, chosenEffortOnly: true };
    const compile = (model: string, effort?: string) =>
      compileClaudeModelSelection(
        {
          instanceId: ProviderInstanceId.make("api-effort"),
          model,
          ...(effort ? { options: [{ id: "effort", value: effort }] } : {}),
        },
        catalog,
      );
    for (const model of ["glm-5.4", "claude-sonnet-5-6"]) {
      for (const unpicked of [compile(model), compile(model, "default")]) {
        assert.isUndefined(unpicked.effort);
        assert.isTrue(unpicked.effortUnset);
      }
      assert.strictEqual(compile(model, "low").effort, "low");
      assert.isUndefined(compile(model, "low").effortUnset);
    }
  });
});
