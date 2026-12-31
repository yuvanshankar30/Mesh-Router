import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  hasHostedPairingRequest,
  isHostedStaticApp,
  readHostedPairingRequest,
} from "./hostedPairing";

describe("hostedPairing", () => {
  it("reads hosted pairing host and query token parameters", () => {
    const url = new URL("https://meshrouter.example.com/pair?host=100.64.1.2:3773&token=ABCD1234");

    expect(readHostedPairingRequest(url)).toEqual({
      host: "100.64.1.2:3773",
      token: "ABCD1234",
      label: "",
    });
    expect(hasHostedPairingRequest(url)).toBe(true);
  });
});

describe("behind the gate", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is always the hosted app and takes no backend from a link", () => {
    vi.stubEnv("VITE_MESH_GATE", "1");
    const url = new URL("https://ai.example.com/pair?host=https://evil.example.com#token=abc");

    expect(isHostedStaticApp(url)).toBe(true);
    expect(readHostedPairingRequest(url)).toBeNull();
  });
});
