import { describe, expect, it } from "vite-plus/test";

import { deleteEnv, envNamesOf, fillNewEnv, withBothEnvNames } from "./envNames.ts";
import { OLD_ENV, OLD_SHORT_ENV } from "./legacyNames.ts";

describe("settings with their old names", () => {
  it("count under the new names too, so telemetry stays off and the network setting stays", () => {
    const environment: Record<string, string | undefined> = {
      [`${OLD_ENV}TELEMETRY_ENABLED`]: "false",
      [`${OLD_ENV}LAN`]: "false",
      [`${OLD_SHORT_ENV}CODEX_BIN`]: "/opt/codex",
      PATH: "/bin",
    };
    fillNewEnv(environment);
    expect(environment).toMatchObject({
      MESHROUTER_TELEMETRY_ENABLED: "false",
      MESHROUTER_LAN: "false",
      MESH_CODEX_BIN: "/opt/codex",
      PATH: "/bin",
    });
  });

  it("do not replace a new name that is set", () => {
    const environment = { [`${OLD_ENV}LAN`]: "true", MESHROUTER_LAN: "false" };
    fillNewEnv(environment);
    expect(environment.MESHROUTER_LAN).toBe("false");
    expect(withBothEnvNames(environment)).toEqual({
      MESHROUTER_LAN: "false",
      [`${OLD_ENV}LAN`]: "false",
    });
  });

  it("do not say where releases come from: an old address can be the original program's", () => {
    const environment: Record<string, string | undefined> = {
      [`${OLD_ENV}RELEASE_BASE_URL`]: "https://releases.example.com",
    };
    fillNewEnv(environment);
    expect(environment.MESHROUTER_RELEASE_BASE_URL).toBeUndefined();
  });

  it("never copy an account's secret to a second name, which nothing takes out again", () => {
    const secrets = { MESHROUTER_API_KEY: "key", MESHROUTER_BRIDGE_TOKEN: "token" };
    expect(withBothEnvNames(secrets)).toEqual(secrets);
    expect(envNamesOf("MESHROUTER_BRIDGE_TOKEN")).toEqual(["MESHROUTER_BRIDGE_TOKEN"]);
  });

  it("are removed together", () => {
    const environment = { [`${OLD_ENV}LAN`]: "true", MESHROUTER_LAN: "true", PATH: "/bin" };
    deleteEnv(environment, "MESHROUTER_LAN");
    expect(environment).toEqual({ PATH: "/bin" });
    expect(envNamesOf("PATH")).toEqual(["PATH"]);
  });
});
