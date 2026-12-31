import { OLD_DESKTOP_SCHEME } from "@meshrouter/contracts/legacyNames";
import { describe, expect, it } from "vite-plus/test";

import { readPairingAppLink, resolveRemotePairingTarget } from "./remote.ts";

describe("remote", () => {
  it("derives backend urls and token from a pairing url", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl: "https://remote.example.com/pair#token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("accepts pairing urls that still use a query token", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl: "https://remote.example.com/pair?token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("derives backend urls from hosted app pairing links", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl:
          "https://meshrouter.example.com/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%3A44342%2F#token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://desktop.tailnet.ts.net:44342/",
      wsBaseUrl: "wss://desktop.tailnet.ts.net:44342/",
    });
  });

  it("derives backend urls from a host and pairing code", () => {
    expect(
      resolveRemotePairingTarget({
        host: "https://remote.example.com",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("preserves host ports when normalizing a bare host input", () => {
    expect(
      resolveRemotePairingTarget({
        host: "myserver.com:3000",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://myserver.com:3000/",
      wsBaseUrl: "wss://myserver.com:3000/",
    });
  });

  it("reads pairing urls from app links on every channel scheme", () => {
    const pairingUrl = "https://vps.example.com/pair#token=ABC123";
    const appLink = `meshrouter://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`;
    expect(readPairingAppLink(appLink)).toBe(pairingUrl);
    for (const scheme of ["meshrouter-dev", OLD_DESKTOP_SCHEME, `${OLD_DESKTOP_SCHEME}-dev`])
      expect(readPairingAppLink(appLink.replace("meshrouter", scheme)), scheme).toBe(pairingUrl);
    expect(readPairingAppLink("meshrouter://pair")).toBeNull();
    expect(readPairingAppLink(appLink.replace("//pair?", "//pair/other?"))).toBeNull();
    expect(
      readPairingAppLink(`meshrouter://threads?pairingUrl=${encodeURIComponent(pairingUrl)}`),
    ).toBeNull();
    expect(
      readPairingAppLink(`https://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`),
    ).toBeNull();
  });
});

describe("remote behind a gate mount", () => {
  it("keeps the computer's mount path and drops any page under it", () => {
    for (const input of [
      { pairingUrl: "https://ai.example.com/env/pc/pair#token=abc" },
      { host: "https://ai.example.com/env/pc", pairingCode: "abc" },
    ]) {
      expect(resolveRemotePairingTarget(input)).toEqual({
        credential: "abc",
        httpBaseUrl: "https://ai.example.com/env/pc/",
        wsBaseUrl: "wss://ai.example.com/env/pc/",
      });
    }
  });
});
