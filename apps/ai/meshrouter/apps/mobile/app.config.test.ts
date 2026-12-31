import { afterEach, expect, it, vi } from "vite-plus/test";

import packageJson from "./package.json" with { type: "json" };
import { DEFAULT_MOBILE_THEME_ID, getMobileThemeVariables } from "./src/lib/mobileTheme";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  // Only what is set: the config copies this into process.env, where undefined becomes a string.
  loadRepoEnv: () =>
    Object.fromEntries(
      [
        "APP_VARIANT",
        "MESHROUTER_APP_ID",
        "MESHROUTER_BUILD_NUMBER",
        "MESHROUTER_GATE_URL",
      ].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])),
    ),
}));

// Never a settings.json that happens to be on this computer.
const hosting = vi.hoisted(() => ({
  settings: null as { origin: string; appBundleId: string | undefined } | null,
}));
vi.mock("../../scripts/lib/hosting-settings.ts", () => ({
  loadHostingSettings: () => hosting.settings,
}));

afterEach(() => {
  hosting.settings = null;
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

it("builds no account sign-in SDK into the app, as no screen can reach one", async () => {
  const { plugins = [], extra } = await loadConfig("production");
  const names = plugins.map((plugin) => (typeof plugin === "string" ? plugin : plugin[0]));
  expect(names).not.toContain("@clerk/expo");
  expect(extra).not.toHaveProperty("clerk");
  expect(
    Object.keys(packageJson.dependencies).filter((name) => name.startsWith("@clerk/")),
  ).toEqual([]);
});

it("starts on the page color of each theme", async () => {
  const { plugins = [] } = await loadConfig("production");
  const splash = plugins.find((plugin) => plugin[0] === "expo-splash-screen")?.[1];
  const page = (appearance: "light" | "dark") =>
    getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, appearance)["--color-screen"];
  expect(splash).toMatchObject({
    backgroundColor: page("light"),
    dark: { backgroundColor: page("dark") },
    ios: { dark: { backgroundColor: page("dark") } },
  });
});

it("never points at MeshRouter's updates, team or cloud", async () => {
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

it("takes the site and app id from the hosting settings", async () => {
  hosting.settings = { origin: "https://ai.kite.example", appBundleId: "com.kite.meshrouter" };
  const config = await loadConfig("production");
  expect(config.ios?.bundleIdentifier).toBe("com.kite.meshrouter");
  expect(config.extra?.gateUrl).toBe("https://ai.kite.example");
  expect(config.ios?.infoPlist?.MeshRouterGateURL).toBe("https://ai.kite.example");
});

it("rejects a gate address that disagrees with the hosting settings", async () => {
  hosting.settings = { origin: "https://ai.kite.example", appBundleId: undefined };
  vi.stubEnv("MESHROUTER_GATE_URL", "https://other.kite.example");
  await expect(loadConfig("production")).rejects.toThrow("MESHROUTER_GATE_URL differs");
});

it("asks for the camera, and names the widget's limits, as the app itself does", async () => {
  const { plugins = [] } = await loadConfig("production");
  const camera = plugins.find((plugin) => plugin[0] === "expo-camera")?.[1];
  // A person without a website scans a computer's own code.
  expect(camera.cameraPermission).not.toContain("website");
  const widgets = JSON.stringify(plugins.find((plugin) => plugin[0] === "expo-widgets"));
  expect(widgets).toContain('"name":"5-hour","value":"session"');
  expect(widgets).not.toContain("Session");
});
