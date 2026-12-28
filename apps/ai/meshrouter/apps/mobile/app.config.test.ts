import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  // Only what is set: the config copies this into process.env, where undefined becomes a string.
  loadRepoEnv: () =>
    Object.fromEntries(
      ["APP_VARIANT", "MESHROUTER_APP_ID", "MESHROUTER_BUILD_NUMBER"].flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    ),
}));

afterEach(() => {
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
  [undefined, "com.example.meshrouter"],
  ["production", "com.example.meshrouter"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
});

it("never points at T3's updates, team or cloud", async () => {
  const config = await loadConfig("production");
  expect(config.updates).toEqual({ enabled: false });
  expect(config.ios?.appleTeamId).toBeUndefined();
  expect(config.ios?.associatedDomains).toBeUndefined();
  expect(config.owner).toBeUndefined();
  expect(config.extra?.gateUrl).toBe("https://meshrouter.example.com");
  expect(config.extra?.relay.url).toBeNull();
  expect(config.extra?.observability.tracesUrl).toBeNull();
});

it("takes the app id and build number for a release from the environment", async () => {
  vi.stubEnv("MESHROUTER_APP_ID", "com.example.own");
  vi.stubEnv("MESHROUTER_BUILD_NUMBER", "202601010000");
  const config = await loadConfig("production");
  expect(config.ios?.bundleIdentifier).toBe("com.example.own");
  expect(config.ios?.buildNumber).toBe("202601010000");
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)com.example.own",
  ]);
  expect((await loadConfig("development")).ios?.bundleIdentifier).toBe(
    "com.example.meshrouter.dev",
  );
});

it.each([
  ["MESHROUTER_APP_ID", "not an id"],
  ["MESHROUTER_BUILD_NUMBER", "1-beta"],
])("rejects a bad %s", async (name, value) => {
  vi.stubEnv(name, value);
  await expect(loadConfig("production")).rejects.toThrow(name);
});
