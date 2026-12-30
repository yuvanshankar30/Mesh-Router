import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks the gate once a minute while every computer is on, and every 15 s while one is off", async () => {
  vi.useFakeTimers({ now: 0 });
  let online = true;
  let asked = 0;
  vi.stubGlobal("fetch", async (input: URL) => {
    if (new URL(input).pathname === "/gate/computers") {
      asked += 1;
      return Response.json({ computers: [{ id: "pc", label: "pc", online }] });
    }
    return Response.json({
      environmentId: "env-pc",
      label: "Workshop",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "1.0.0",
      capabilities: { repositoryIdentity: true },
    });
  });
  vi.stubGlobal("window", {
    location: { origin: "https://ai.example.com" },
    localStorage: { getItem: () => null, setItem: () => {} },
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  const { gateRegistrations } = await import("./computers");

  const fiber = Effect.runFork(Stream.runDrain(gateRegistrations));
  try {
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // At the start and then each minute.
    expect(asked).toBe(6);

    online = false;
    asked = 0;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(asked).toBeGreaterThanOrEqual(19);
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
  }
});
