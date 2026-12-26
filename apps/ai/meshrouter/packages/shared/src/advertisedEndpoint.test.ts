import { describe, expect, it } from "vite-plus/test";

import {
  createAdvertisedEndpoint,
  type CreateAdvertisedEndpointInput,
  deriveWsBaseUrl,
  normalizeHttpBaseUrl,
} from "./advertisedEndpoint.ts";

describe("createAdvertisedEndpoint", () => {
  const input = {
    id: "e1",
    label: "Local",
    provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
    reachability: "loopback",
    source: "desktop-core",
  } satisfies Omit<CreateAdvertisedEndpointInput, "httpBaseUrl">;

  it("marks plain-http endpoints as mixed-content blocked for hosted apps", () => {
    const endpoint = createAdvertisedEndpoint({
      ...input,
      httpBaseUrl: "http://192.168.1.10:8317",
    });
    expect(endpoint.compatibility.hostedHttpsApp).toBe("mixed-content-blocked");
    expect(endpoint.compatibility.desktopApp).toBe("compatible");
    expect(endpoint.wsBaseUrl).toBe("ws://192.168.1.10:8317/");
  });
});

describe("normalizeHttpBaseUrl", () => {
  it("keeps a gate mount and drops any other path", () => {
    expect(normalizeHttpBaseUrl("wss://gate.test/env/mac/ws?x=1#y")).toBe(
      "https://gate.test/env/mac/",
    );
    expect(deriveWsBaseUrl("https://gate.test/env/mac")).toBe("wss://gate.test/env/mac/");
    expect(normalizeHttpBaseUrl("https://host.test/settings")).toBe("https://host.test/");
  });
});
