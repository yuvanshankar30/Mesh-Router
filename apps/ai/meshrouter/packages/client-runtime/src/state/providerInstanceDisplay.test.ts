import { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { resolveProviderInstanceBadges, sharesApiProviderLogo } from "./providerInstanceDisplay.ts";
import type { ThreadListProvider } from "./threadListEnvironments.ts";
import { resolveThreadProviderInstance } from "./threadProviderInstance.ts";

describe("Pi API account badges", () => {
  const pi = ProviderDriverKind.make("pi");
  const claude = ProviderDriverKind.make("claudeAgent");

  it("gives every Pi API account distinguishing initials and keeps non-Pi logo siblings apart", () => {
    const entries = [
      {
        instanceId: "api-deepseek",
        displayName: "DeepSeek",
        driverKind: pi,
        apiProviderId: "deepseek",
        accentColor: "#2563eb",
        enabled: true,
      },
      {
        instanceId: "api-sandbox",
        displayName: "Demo Sandbox",
        driverKind: pi,
        apiProviderId: "custom-openai",
        enabled: true,
      },
      {
        instanceId: "api-nebius",
        displayName: "Token Factory",
        driverKind: pi,
        apiProviderId: "nebius",
        enabled: true,
      },
      {
        instanceId: "api-openrouter-work",
        displayName: "OpenRouter Work",
        driverKind: claude,
        apiProviderId: "openrouter",
        enabled: true,
      },
      {
        instanceId: "api-openrouter-personal",
        displayName: "OpenRouter Personal",
        driverKind: claude,
        apiProviderId: "openrouter",
        enabled: true,
      },
    ];

    const badges = resolveProviderInstanceBadges(entries);

    expect(badges.get("api-deepseek")).toBeDefined();
    expect(badges.get("api-sandbox")).toBeDefined();
    expect(badges.get("api-nebius")).toBe("TF");
    expect(
      new Set([badges.get("api-deepseek"), badges.get("api-sandbox"), badges.get("api-nebius")])
        .size,
    ).toBe(3);
    expect(badges.get("api-openrouter-work")).toBe("OW");
    expect(badges.get("api-openrouter-personal")).toBe("OP");
    expect(sharesApiProviderLogo(entries[0]!, entries[1]!)).toBe(false);
    expect(sharesApiProviderLogo(entries[3]!, entries[4]!)).toBe(true);
  });

  it("carries distinguishing initials and accent color onto thread rows for Pi API accounts", () => {
    const deepseek = ProviderInstanceId.make("api-deepseek");
    const sandbox = ProviderInstanceId.make("api-sandbox");
    const providers: ReadonlyArray<ThreadListProvider> = [
      {
        instanceId: deepseek,
        driver: pi,
        displayName: "DeepSeek",
        accentColor: "#2563eb",
        apiProvider: { id: "deepseek", name: "DeepSeek" },
        enabled: true,
      },
      {
        instanceId: sandbox,
        driver: pi,
        displayName: "Demo Sandbox",
        apiProvider: { id: "custom-openai", name: "Demo Sandbox" },
        enabled: true,
      },
    ];
    const threadFor = (instanceId: ProviderInstanceId) =>
      ({
        environmentId: EnvironmentId.make("env-1"),
        id: ThreadId.make(`thread-${instanceId}`),
        modelSelection: { instanceId, model: "model-a" },
        runtime: null,
      }) as unknown as EnvironmentThreadShell;

    const first = resolveThreadProviderInstance(providers, threadFor(deepseek));
    const second = resolveThreadProviderInstance(providers, threadFor(sandbox));

    expect(first).toMatchObject({
      driverKind: pi,
      apiProviderId: "deepseek",
      accentColor: "#2563eb",
      showBadge: true,
    });
    expect(second).toMatchObject({
      driverKind: pi,
      apiProviderId: "custom-openai",
      accentColor: undefined,
      showBadge: true,
    });
    expect(first?.initials).toBeTruthy();
    expect(second?.initials).toBeTruthy();
    expect(first?.initials).not.toBe(second?.initials);
  });
});
