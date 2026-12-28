import { describe, expect, it } from "@effect/vitest";

import {
  API_PROVIDERS,
  accountUsesSmallestContextWindow,
  apiProviderHarnesses,
  getApiProvider,
  resolveApiProviderEndpoint,
} from "./apiProviders.ts";

const HARNESSES = ["claudeAgent", "codex"] as const;

describe("the API provider catalog", () => {
  it("lists 25 hosted providers, 4 local ones and 2 custom kinds under unique ids", () => {
    const count = (group: string) => API_PROVIDERS.filter((p) => p.group === group).length;
    expect(new Set(API_PROVIDERS.map((p) => p.id)).size).toBe(API_PROVIDERS.length);
    expect(count("popular") + count("open")).toBe(25);
    expect(count("local")).toBe(4);
    expect(count("custom")).toBe(2);
  });

  it("has the address every offered program needs, over https when hosted", () => {
    for (const provider of API_PROVIDERS) {
      if (provider.address === "required") continue;
      for (const harness of HARNESSES) {
        const resolved = resolveApiProviderEndpoint({ id: provider.id }, harness);
        expect(resolved.ok, `${provider.id} ${harness}`).toBe(provider[harness] !== null);
        if (resolved.ok && provider.address === "fixed") {
          expect(resolved.endpoint.baseUrl).toMatch(/^https:\/\//);
          expect(resolved.endpoint.modelsUrl).toMatch(/^https:\/\//);
          if (resolved.endpoint.wire === "anthropic") {
            expect(resolved.endpoint.baseUrl).not.toMatch(/\/v1$/);
          }
        }
      }
      expect(provider.modelsPublic).toBe(
        ["huggingface", "sambanova", "novita", "nvidia"].includes(provider.id),
      );
    }
  });

  it("warns about the smallest context only where the route is translated", () => {
    expect(accountUsesSmallestContextWindow({ id: "anthropic" }, "claudeAgent")).toBe(false);
    expect(accountUsesSmallestContextWindow({ id: "openai" }, "codex")).toBe(false);
    expect(accountUsesSmallestContextWindow({ id: "anthropic" }, "codex")).toBe(true);
    expect(accountUsesSmallestContextWindow({ id: "openai" }, "claudeAgent")).toBe(true);
    expect(accountUsesSmallestContextWindow({ id: "openrouter" }, "claudeAgent")).toBe(true);
    expect(accountUsesSmallestContextWindow({ id: "openrouter" }, "codex")).toBe(true);
  });

  it("passes through only where the provider speaks the program's own format", () => {
    const wire = (id: string, harness: (typeof HARNESSES)[number]) => {
      const resolved = resolveApiProviderEndpoint({ id }, harness);
      return resolved.ok ? resolved.endpoint.wire : resolved.problem;
    };
    expect(wire("openrouter", "claudeAgent")).toBe("anthropic");
    expect(wire("openrouter", "codex")).toBe("chat");
    expect(wire("openai", "claudeAgent")).toBe("chat");
    expect(wire("openai", "codex")).toBe("responses");
    expect(wire("anthropic", "codex")).toBe("harnessUnavailable");
    expect(wire("custom-anthropic", "codex")).toBe("harnessUnavailable");
    expect(wire("nope", "codex")).toBe("unknownProvider");
    expect(getApiProvider("nope")).toBeUndefined();
  });

  it("runs every provider on Pi, in that provider's own format where Pi speaks it", () => {
    const wire = (id: string) => {
      const resolved = resolveApiProviderEndpoint({ id, baseUrl: "https://own.test/v1" }, "pi");
      return resolved.ok ? [resolved.endpoint.wire, resolved.endpoint.pi] : resolved.problem;
    };
    expect(wire("anthropic")).toEqual(["anthropic", true]);
    expect(wire("custom-anthropic")).toEqual(["anthropic", true]);
    expect(wire("openai")).toEqual(["responses", true]);
    for (const id of ["deepseek", "nebius", "custom-openai"]) {
      expect(wire(id), id).toEqual(["chat", true]);
    }
    // Vercel's gateway is an own address.
    expect(
      resolveApiProviderEndpoint(
        { id: "custom-openai", baseUrl: "https://ai-gateway.vercel.sh/v1" },
        "pi",
      ),
    ).toMatchObject({ endpoint: { wire: "chat", pi: true } });
    for (const provider of API_PROVIDERS) {
      expect(apiProviderHarnesses(provider), provider.id).toContain("pi");
    }
    // Claude Code and Codex are not told they are Pi.
    expect(resolveApiProviderEndpoint({ id: "deepseek" }, "codex")).not.toHaveProperty(
      "endpoint.pi",
    );
  });

  it("starts DeepSeek, Token Factory and an own OpenAI-style address on Pi", () => {
    expect(
      API_PROVIDERS.filter((provider) => provider.suggestedHarness === "pi").map((p) => p.id),
    ).toEqual(["deepseek", "nebius", "custom-openai"]);
  });

  it("ignores a typed address for a fixed provider, so its key goes nowhere else", () => {
    const resolved = resolveApiProviderEndpoint(
      { id: "openrouter", baseUrl: "https://elsewhere.test/v1" },
      "codex",
    );
    expect(resolved).toMatchObject({
      endpoint: { baseUrl: "https://openrouter.ai/api/v1" },
    });
  });

  const custom = (baseUrl: string, id = "custom-openai") =>
    resolveApiProviderEndpoint({ id, baseUrl }, "claudeAgent");

  it("accepts https anywhere and http only on the person's own network", () => {
    for (const address of [
      "https://models.example.test/v1",
      "http://localhost:1234/v1",
      "http://127.0.0.1:8000/v1",
      "http://192.168.1.20:8000/v1",
      "http://10.0.0.4/v1",
      "http://studio.local:1234/v1",
      "http://[::1]:8000/v1",
    ]) {
      expect(custom(address).ok, address).toBe(true);
    }
    expect(custom("http://models.example.com/v1")).toMatchObject({
      problem: "addressNotPrivateHttp",
    });
    expect(custom("http://8.8.8.8/v1")).toMatchObject({ problem: "addressNotPrivateHttp" });
  });

  it("refuses credentials, queries, other schemes and metadata addresses", () => {
    for (const address of [
      "https://user@models.example.test/v1",
      "https://user:secret@models.example.test/v1",
      "https://models.example.test/v1?key=1",
      "https://models.example.test/v1#part",
      "http://169.254.169.254/latest",
      "https://169.254.1.1/v1",
      "http://[fe80::1]:8000/v1",
      "http://[::ffff:169.254.169.254]/v1",
      "file:///etc/passwd",
      "ftp://models.example.test",
      "models.example.test/v1",
    ]) {
      expect(custom(address), address).toEqual({ ok: false, problem: "addressInvalid" });
    }
    expect(custom("  ")).toEqual({ ok: false, problem: "addressMissing" });
  });

  it("trims trailing paths and derives the model list", () => {
    for (const address of [
      "http://localhost:1234/v1/",
      "http://localhost:1234/v1/chat/completions",
      "http://localhost:1234/v1/models",
      "http://localhost:1234/v1/responses",
    ]) {
      expect(custom(address)).toMatchObject({
        endpoint: {
          baseUrl: "http://localhost:1234/v1",
          modelsUrl: "http://localhost:1234/v1/models",
        },
      });
    }
    expect(custom("https://proxy.example.test/api/v1/messages", "custom-anthropic")).toMatchObject({
      endpoint: {
        baseUrl: "https://proxy.example.test/api",
        modelsUrl: "https://proxy.example.test/api/v1/models",
      },
    });
    expect(resolveApiProviderEndpoint({ id: "ollama" }, "codex")).toMatchObject({
      endpoint: { baseUrl: "http://localhost:11434/v1" },
    });
  });
});
