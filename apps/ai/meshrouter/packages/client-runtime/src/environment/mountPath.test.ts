import { describe, expect, it } from "vite-plus/test";

import { rpcSocketUrl } from "../authorization/remote.ts";
import { makeEnvironmentHttpApiUrlBuilder } from "../rpc/http.ts";
import { resolveAssetUrl } from "../state/assetUrlMinter.ts";
import { environmentEndpointUrl, resolveEnvironmentUrl } from "./endpoint.ts";

const root = "https://host.example.com/";
const mounted = "https://ai.example.com/env/ypc/";

describe("environment base URLs with a mount path", () => {
  it("keeps endpoint, API and asset URLs under the mount", () => {
    expect(environmentEndpointUrl(mounted, "/oauth/token")).toBe(`${mounted}oauth/token`);
    expect(makeEnvironmentHttpApiUrlBuilder(mounted).auth.webSocketTicket()).toBe(
      `${mounted}api/auth/websocket-ticket`,
    );
    expect(resolveAssetUrl(mounted, "/api/assets/t/a.png?x=1")).toBe(
      `${mounted}api/assets/t/a.png?x=1`,
    );
    expect(resolveAssetUrl(mounted, "https://cdn.example.com/a.png")).toBe(
      "https://cdn.example.com/a.png",
    );
    expect(resolveEnvironmentUrl(mounted, "//cdn.example.com/a.png").host).toBe("cdn.example.com");
    expect(rpcSocketUrl("wss://ai.example.com/env/ypc/").href).toBe(
      "wss://ai.example.com/env/ypc/ws",
    );
  });

  it("leaves root bases and explicit socket paths as before", () => {
    expect(environmentEndpointUrl(root, "/oauth/token")).toBe(`${root}oauth/token`);
    expect(resolveAssetUrl(root, "/api/assets/t/a.png")).toBe(`${root}api/assets/t/a.png`);
    expect(rpcSocketUrl("wss://host.example.com").href).toBe("wss://host.example.com/ws");
    expect(rpcSocketUrl("wss://host.example.com/socket").href).toBe(
      "wss://host.example.com/socket",
    );
  });
});
