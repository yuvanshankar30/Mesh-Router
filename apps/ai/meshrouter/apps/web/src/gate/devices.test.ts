import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { isGateApp } from "../env";
import { readDevices, removeDevice } from "./devices";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Stands in for a page whose head holds the gate's tag, or does not. */
const page = (tagged: boolean) => ({
  head: {
    querySelector: (selector: string) =>
      tagged && selector === 'meta[name="meshrouter-gate"][content="1"]' ? {} : null,
  },
});

describe("isGateApp", () => {
  it("is true only for a page with the gate's tag, or the flag tests set", () => {
    vi.stubEnv("VITE_MESH_GATE", "");
    expect(isGateApp()).toBe(false);
    vi.stubGlobal("document", page(false));
    expect(isGateApp()).toBe(false);
    vi.stubGlobal("document", page(true));
    expect(isGateApp()).toBe(true);
    vi.stubGlobal("document", page(false));
    vi.stubEnv("VITE_MESH_GATE", "1");
    expect(isGateApp()).toBe(true);
  });
});

describe("devices", () => {
  const answer = (response: () => Promise<Response>) => {
    const sent = vi.fn((_url: string, _init?: RequestInit) => response());
    vi.stubGlobal("fetch", sent);
    return sent;
  };

  it("tells the list, a refused session and no answer apart", async () => {
    answer(async () => Response.json([]));
    await expect(readDevices()).resolves.toEqual({ state: "ok", devices: [] });
    answer(async () => Response.json({ error: "website_only" }, { status: 403 }));
    await expect(readDevices()).resolves.toEqual({ state: "websiteOnly" });
    for (const response of [
      async () => Response.json({ error: "forbidden" }, { status: 403 }),
      async () => new Response("<html>", { status: 200 }),
      async () => Response.json({}),
      async () => Promise.reject(new TypeError("offline")),
    ]) {
      answer(response);
      await expect(readDevices()).resolves.toEqual({ state: "unreachable" });
    }
  });

  it("removes by id, and says when the gate did not", async () => {
    const sent = answer(async () => new Response(null, { status: 204 }));
    await expect(removeDevice("abc")).resolves.toBe(true);
    expect(sent).toHaveBeenCalledWith(
      "/gate/devices/remove",
      expect.objectContaining({ method: "POST", body: '{"id":"abc"}' }),
    );
    answer(async () => Response.json({ error: "website_only" }, { status: 403 }));
    await expect(removeDevice("abc")).resolves.toBe(false);
    answer(async () => Promise.reject(new TypeError("offline")));
    await expect(removeDevice("abc")).resolves.toBe(false);
  });
});
