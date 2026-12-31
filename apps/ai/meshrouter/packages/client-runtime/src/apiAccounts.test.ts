import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { API_PROVIDERS } from "@meshrouter/shared/apiProviders";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "@effect/vitest";

import {
  apiAccountCheckMessage,
  apiAccountHarnesses,
  apiAccountModelsOf,
  apiAccountProblems,
  apiModelRows,
  apiProgramInstaller,
  apiServiceName,
  newApiAccountDraft,
  newApiAccountId,
  newApiAccountInstance,
  apiHarnessLabel,
  preselectedModels,
  suggestedApiAccountName,
  withApiAccountAddress,
  withApiAccountHarness,
  withApiAccountModels,
  withFoundModels,
} from "./apiAccounts.ts";
import { apiProviderLogo } from "./apiProviderLogos.ts";
import { providerGroupKey } from "./modelPickerAccounts.ts";
import { missingApiProgramNote } from "./newProvider.ts";
import { providerPageStatus } from "./providerPageText.ts";
import { getProviderInstanceSummary } from "./providerStatus.ts";

const KEY = "sk-test-REALKEY-do-not-leak";
const models = [
  { id: "z-ai/glm-5.4", name: "GLM 5.4", contextWindow: 200_000, images: false },
  { id: "other", name: "Other" },
];

describe("API account forms", () => {
  it("has a logo for every catalog entry that names one, and initials for the rest", () => {
    for (const provider of API_PROVIDERS) {
      expect(apiProviderLogo(provider.id) !== undefined, provider.id).toBe(provider.logo !== null);
    }
    expect(apiProviderLogo("from-a-newer-server")).toBeUndefined();
  });

  it("offers Pi only where the computer knows it, and starts there when suggested", () => {
    expect(newApiAccountDraft("deepseek", true).harness).toBe("pi");
    expect(newApiAccountDraft("deepseek").harness).toBe("claudeAgent");
    expect(newApiAccountDraft("openrouter", true).harness).toBe("claudeAgent");
    expect(apiAccountHarnesses("openrouter", true)).toEqual(["claudeAgent", "codex", "pi"]);
    expect(apiAccountHarnesses("openrouter", false)).toEqual(["claudeAgent", "codex"]);
    expect(apiHarnessLabel(ProviderDriverKind.make("pi"))).toBe("through Pi");
  });

  it("changes an account's program without carrying the old one's settings over", () => {
    const before = newApiAccountInstance(
      { ...newApiAccountDraft("openrouter"), apiKey: KEY, models },
      "OpenRouter",
    );
    const after = withApiAccountHarness(before, "pi");
    expect(after).toEqual({
      ...before,
      driver: "pi",
      config: { customModels: (before.config as { customModels: unknown }).customModels },
    });
    const redacted = [
      { name: "MESHROUTER_API_KEY", value: "", sensitive: true, valueRedacted: true },
    ];
    // To Pi and back, a turned off account stays off and its saved key is left alone.
    const off = { ...before, enabled: false, environment: redacted };
    const back = withApiAccountHarness(withApiAccountHarness(off, "pi"), "claudeAgent");
    expect(back).toMatchObject({ driver: "claudeAgent", enabled: false, environment: redacted });
    expect(apiAccountModelsOf(back)).toEqual(models);
  });

  it("builds an account with the key only in a sensitive variable", () => {
    const draft = { ...newApiAccountDraft("openrouter"), apiKey: ` ${KEY} `, models };
    const instance = newApiAccountInstance(draft, "OpenRouter");
    expect(instance).toEqual({
      driver: "claudeAgent",
      displayName: "OpenRouter",
      enabled: true,
      usageAccess: "allowed",
      apiProvider: {
        id: "openrouter",
        modelInfo: { "z-ai/glm-5.4": { contextWindow: 200_000, images: false } },
      },
      environment: [{ name: "MESHROUTER_API_KEY", value: KEY, sensitive: true }],
      config: {
        customModels: [
          { slug: "z-ai/glm-5.4", name: "GLM 5.4" },
          { slug: "other", name: "Other" },
        ],
      },
    });
    expect(apiAccountModelsOf(instance)).toEqual(models);
  });

  it("changes models without touching the saved key, and needs the key for a new address", () => {
    const redacted = [
      { name: "MESHROUTER_API_KEY", value: "", sensitive: true, valueRedacted: true },
    ];
    const saved = {
      ...newApiAccountInstance({ ...newApiAccountDraft("ollama"), models }, "Ollama"),
      environment: redacted,
    };
    expect(withApiAccountModels(saved, [models[1]!])).toMatchObject({
      environment: redacted,
      apiProvider: { modelInfo: {} },
      config: { customModels: [{ slug: "other" }] },
    });
    expect(withApiAccountAddress(saved, "http://10.0.0.2:11434/v1", "")).toMatchObject({
      environment: [],
      apiProvider: { baseUrl: "http://10.0.0.2:11434/v1" },
    });
  });

  it("never gives a new account the id of a removed one, and numbers it by the names in use", () => {
    const draft = newApiAccountDraft("openrouter");
    const ids = new Set(Array.from({ length: 50 }, () => newApiAccountId(draft)));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^api-openrouter-[a-z0-9]{8}$/);

    const named = (displayName: string) => newApiAccountInstance({ ...draft, models }, displayName);
    expect(suggestedApiAccountName(draft, undefined)).toBe("OpenRouter");
    expect(suggestedApiAccountName(draft, { a: named("OpenRouter") })).toBe("OpenRouter 2");
    expect(suggestedApiAccountName(draft, { b: named("OpenRouter 2") })).toBe("OpenRouter");
  });

  it("keeps an unticked saved model in the list, and moves no row", () => {
    const [glm, other] = models as [(typeof models)[0], (typeof models)[1]];
    const first = apiModelRows([other], [other], [glm]);
    expect(first.all).toEqual([other, glm]);
    expect(apiModelRows(first.kept, [], [glm]).all).toEqual([other, glm]);
    const typed = { id: "typed", name: "typed" };
    const added = apiModelRows(first.kept, [other, typed], [glm]);
    expect(added.all).toEqual([other, typed, glm]);
    expect(apiModelRows(added.kept, [typed], [glm]).all).toEqual([other, typed, glm]);
  });

  it("names a custom address by its account and any other provider by its service", () => {
    expect(apiServiceName({ id: "custom-openai", name: "OpenAI-compatible" }, "Office")).toBe(
      "Office",
    );
    expect(apiServiceName({ id: "openrouter", name: "OpenRouter" }, "Office")).toBe("OpenRouter");
  });

  it("ticks only known models", () => {
    expect(preselectedModels("openrouter", models).map((model) => model.id)).toEqual([
      "z-ai/glm-5.4",
    ]);
    expect(newApiAccountDraft("anthropic").harness).toBe("claudeAgent");
  });

  it("unticks what a new address does not list, but nothing typed by hand", () => {
    const model = (id: string) => ({ id, name: id });
    const typed = model("typed");
    const first = withFoundModels(newApiAccountDraft("custom-openai"), [model("a"), model("both")]);
    expect(first.models).toEqual([]);
    const chosen = { ...first, models: [model("a"), typed, model("both")] };
    const both = { ...model("both"), contextWindow: 8000 };
    // The kept model takes what the new address says about it.
    const second = withFoundModels(chosen, [model("b"), both]);
    expect(second.models).toEqual([typed, both]);
    expect(withFoundModels(second, [model("c")]).models).toEqual([typed]);
    // An address that lists nothing says nothing about the choice.
    expect(withFoundModels(chosen, [])).toBe(chosen);
    // With nothing left, a known provider's own models are ticked.
    const known = { ...newApiAccountDraft("openrouter"), models: [model("a")], listed: ["a"] };
    expect(withFoundModels(known, models).models.map(({ id }) => id)).toEqual(["z-ai/glm-5.4"]);
  });

  it("allows adding anyway only when the provider could not be reached", () => {
    const draft = { ...newApiAccountDraft("openrouter"), apiKey: KEY, models };
    const failed = (reason: "badKey" | "timeout") =>
      ({ state: "failed", reason, detail: "" }) as const;
    expect(apiAccountProblems(draft, { state: "idle" }, true).canSave).toBe(false);
    expect(apiAccountProblems(draft, failed("timeout"), false).canSave).toBe(false);
    expect(apiAccountProblems(draft, failed("timeout"), true).canSave).toBe(true);
    expect(apiAccountProblems(draft, failed("badKey"), true)).toMatchObject({
      canSave: false,
      key: "OpenRouter rejected this key. Check it and try again.",
    });
  });

  it("says what a check found, about the key only when there was one", () => {
    const say = (
      providerId: string,
      hasKey: boolean,
      check: Parameters<typeof apiAccountCheckMessage>[1],
    ) => apiAccountCheckMessage({ providerId, hasKey }, check);
    const ok = { state: "ok", models, keyChecked: true } as const;
    const unreachable = { state: "failed", reason: "unreachable", detail: "" } as const;

    expect(say("openrouter", true, ok)).toBe("Key works. 2 models found.");
    expect(say("openrouter", true, { ...ok, keyChecked: false })).toBe(
      "Connected. The key gets its first test when you send a message.",
    );
    expect(say("ollama", false, { ...ok, keyChecked: false })).toBe("Connected. 2 models found.");
    expect(say("ollama", false, { ...ok, models: [], keyChecked: false })).toBe(
      "No models that can use tools were found. Add one by ID.",
    );
    // The status already says that none were found.
    expect(
      apiAccountProblems(newApiAccountDraft("ollama"), { ...ok, models: [] }, false).models,
    ).toBe("Choose at least one model.");
    expect(say("openrouter", true, unreachable)).toBe(
      "Couldn't reach OpenRouter. Check the computer's internet connection, or try again later.",
    );
    expect(say("ollama", false, { state: "checking", requestId: 1 })).toBe(
      "Checking the connection...",
    );
    expect(say("ollama", false, unreachable)).toBe(
      "Couldn't reach Ollama. Check the address and that it is running.",
    );
  });

  it("says that the program is missing, and leaves installing it to that program's account", () => {
    const program = {
      instanceId: "codex",
      driver: "codex",
      enabled: true,
      installed: false,
      status: "error",
      auth: { status: "unknown" },
      message: "Could not start Codex CLI.",
      setup: { canAuthenticate: true, canInstall: true },
    } as unknown as ServerProvider;
    const account = {
      ...program,
      instanceId: ProviderInstanceId.make("api-openrouter"),
      apiProvider: { id: "openrouter", name: "OpenRouter" },
      setup: { canAuthenticate: false, canInstall: false },
    };
    expect(apiProgramInstaller(account, [account, program])).toBe(program);
    expect(apiProgramInstaller(account, [account])).toBeUndefined();
    expect(apiProgramInstaller(program, [account, program])).toBeUndefined();
    // Not checked yet.
    const pending = { ...account, status: "warning" } as const;
    expect(apiProgramInstaller(pending, [program])).toBeUndefined();

    expect(getProviderInstanceSummary(account, true).detail).toBe(
      "This account runs on Codex, which isn't installed.",
    );
    expect(getProviderInstanceSummary(program, true).detail).toBe("Could not start Codex CLI.");

    const on = { enabled: true, mixed: false } as never;
    expect(providerPageStatus(account, on, {}, "Mini")).toMatchObject({
      text: "Not installed",
      line: "This account runs on Codex, which isn't installed.",
      full: "This account runs on Codex, which isn't installed. Install Codex on Mini from its own page in Settings → Providers.",
    });
    expect(providerPageStatus(program, on, {}, "Mini")).toMatchObject({ line: null, full: null });

    const note = (providers: ReadonlyArray<ServerProvider>) => {
      const found = missingApiProgramNote({ providers, config: null, label: "Mini" }, "codex");
      return found === null ? null : mSource(found);
    };
    expect(note([program])).toBe(
      "Codex isn't installed on Mini. You can add it now, and it works there once it is.",
    );
    expect(note([{ ...program, installed: true }])).toBeNull();
    expect(note([])).toBeNull();
  });

  it("groups by provider and program, apart from the person's own accounts", () => {
    const entry = (instanceId: string, apiProviderId?: string, driver = "claudeAgent") =>
      providerGroupKey({
        instanceId: ProviderInstanceId.make(instanceId),
        driverKind: ProviderDriverKind.make(driver),
        apiProviderId,
        enabled: true,
      });
    expect(entry("claudeAgent")).toBe("claudeAgent");
    expect(entry("a", "openrouter")).toBe(entry("b", "openrouter"));
    expect(entry("a", "openrouter")).not.toBe(entry("c", "openrouter", "codex"));
    expect(entry("a", "custom-openai")).not.toBe(entry("b", "custom-openai"));
  });
});
