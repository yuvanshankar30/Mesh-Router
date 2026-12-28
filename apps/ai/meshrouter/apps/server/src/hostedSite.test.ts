import { afterEach, assert, it, vi } from "@effect/vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Every text of the server's that names the site, as built with or without a settings file. */
const texts = async (site?: string) => {
  vi.resetModules();
  if (site !== undefined) vi.stubGlobal("__MESHROUTER_SITE__", site);
  const policy = await import("./policy/policyTemplates.ts");
  const prompt = await import("./triage/triagePrompt.ts");
  const triage = await import("./triage/TriageService.ts");
  return [
    policy.windowsAdmx() + policy.windowsAdml(),
    prompt.buildTriageSeedPrompt({
      contextFilePath: "/context.md",
      entry: { kind: "app", client: "a browser" },
    }),
    triage.describeClient({ webDeployment: "hosted" }),
  ];
};

it("names the public site by default", async () => {
  for (const text of await texts()) assert.include(text, "meshrouter.example.com");
});

it("names a private build's own site, and the public one nowhere", async () => {
  for (const text of await texts("https://private.example.net")) {
    assert.include(text, "private.example.net");
    assert.notInclude(text, "meshrouter.example.com");
  }
});
