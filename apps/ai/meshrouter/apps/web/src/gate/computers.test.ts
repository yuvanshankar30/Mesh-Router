import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { afterEach, vi } from "vite-plus/test";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.live(
  "asks the gate once a minute while every computer is on, and every 15 s while one is off",
  () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ now: 0 });
      let online = true;
      let asked = 0;
      const listeners = new Map<string, () => void>();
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
        addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
        removeEventListener: () => {},
      });
      vi.stubGlobal("document", {
        visibilityState: "visible",
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      const { gateRegistrations } = yield* Effect.promise(() => import("./computers"));
      const pass = (ms: number) => Effect.promise(() => vi.advanceTimersByTimeAsync(ms));

      const fiber = yield* Effect.forkChild(Stream.runDrain(gateRegistrations));
      // A little over, so that the answer to the last timed look is in too.
      yield* pass(5 * 60_000 + 5_000);
      // At the start and then each minute.
      expect(asked).toBe(6);

      // The last answer is 5 s old: switching windows asks nothing, a returned network does.
      listeners.get("focus")!();
      yield* pass(1_000);
      expect(asked).toBe(6);
      listeners.get("online")!();
      yield* pass(1_000);
      expect(asked).toBe(7);

      online = false;
      asked = 0;
      yield* pass(5 * 60_000);
      // The first of them within the minute, and from then on each 15 s.
      expect(asked).toBeGreaterThanOrEqual(16);
      yield* Fiber.interrupt(fiber);
    }),
);
