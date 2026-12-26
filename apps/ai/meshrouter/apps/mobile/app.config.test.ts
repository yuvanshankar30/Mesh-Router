import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

vi.mock("../../scripts/lib/hosting-settings.ts", () => ({
  loadHostingSettings: () => hosting.settings,
}));
const hosting = vi.hoisted(() => {
  const settings = { origin: "https://ai.kite.example", appBundleId: "com.kite.meshrouter" };
  return { complete: settings, settings: settings as typeof settings | null };
});

afterEach(() => {
  hosting.settings = hosting.complete;
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.kite.meshrouter"],
  ["production", "com.kite.meshrouter"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
});

it("stops without the hosting settings", async () => {
  hosting.settings = null;
  await expect(loadConfig("production")).rejects.toThrow("settings.example.json");
});

it("never points at T3's updates, team or cloud", async () => {
  const config = await loadConfig("production");
  expect(config.updates).toEqual({ enabled: false });
  expect(config.ios?.appleTeamId).toBeUndefined();
  expect(config.ios?.associatedDomains).toBeUndefined();
  expect(config.owner).toBeUndefined();
  expect(config.extra?.gateUrl).toBe("https://ai.kite.example");
  expect(config.extra?.relay.url).toBeNull();
  expect(config.extra?.observability.tracesUrl).toBeNull();
});
