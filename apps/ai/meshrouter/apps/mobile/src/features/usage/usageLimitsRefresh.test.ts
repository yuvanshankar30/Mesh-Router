import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { environmentIdsKey } from "@meshrouter/client-runtime/state/usage";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

type RefreshResult = AsyncResult.AsyncResult<void, string>;

const state = vi.hoisted(() => ({
  refresh: (_environmentId: string): Promise<RefreshResult> => {
    throw new Error("refresh not set up");
  },
  fresh: [] as Array<boolean | undefined>,
}));
vi.mock("../../state/server", async () => {
  const Effect = await import("effect/Effect");
  return {
    serverEnvironment: {
      refreshProviders: {
        label: "refresh providers",
        run: (
          _registry: unknown,
          input: {
            readonly environmentId: string;
            readonly input?: { readonly limitsOnly?: boolean; readonly fresh?: boolean };
          },
        ) => {
          expect(input.input?.limitsOnly).toBe(true);
          state.fresh.push(input.input?.fresh);
          return Effect.promise(() => state.refresh(input.environmentId)).pipe(
            Effect.flatMap((result) =>
              result._tag === "Failure" ? Effect.failCause(result.cause) : Effect.void,
            ),
          );
        },
      },
    },
  };
});

import {
  limitsAutoRefreshSetAtom,
  limitsRefreshFailuresAtom,
  refreshEnvironmentLimits,
} from "./usageLimitsRefresh";

const success: RefreshResult = AsyncResult.success(undefined);
const failure: RefreshResult = AsyncResult.failure(Cause.fail("offline"));

function setup(refresh: (environmentId: string) => Promise<RefreshResult>) {
  state.refresh = refresh;
  const registry = AtomRegistry.make();
  return {
    registry,
    failures: (ids: readonly EnvironmentId[]) => {
      const atom = limitsRefreshFailuresAtom(environmentIdsKey(ids));
      registry.mount(atom);
      return registry.get(atom);
    },
  };
}

it("skips an automatic refresh inside the throttle window without touching the outcome", async () => {
  const a = EnvironmentId.make("mobile-limits-throttle");
  const { registry, failures } = setup(() => Promise.resolve(failure));
  failures([a]);
  await refreshEnvironmentLimits(registry, a);
  expect(failures([a])).toEqual([a]);
  state.refresh = () => Promise.resolve(success);
  await refreshEnvironmentLimits(registry, a, "opened");
  expect(failures([a])).toEqual([a]);
  await refreshEnvironmentLimits(registry, a);
  expect(failures([a])).toEqual([]);
  // Only the user's refreshes reached the server, and each asked providers to read again.
  expect(state.fresh).toEqual([true, true]);
});

it("tells the computer's timer apart from a person who opened the limits", async () => {
  state.fresh = [];
  const a = EnvironmentId.make("mobile-limits-timer");
  const { registry } = setup(() => Promise.resolve(success));
  await refreshEnvironmentLimits(registry, a, "timer");
  expect(state.fresh).toEqual([undefined]);
  // Home's usage button, which stays mounted while the limits open, just read them.
  registry.mount(limitsAutoRefreshSetAtom.timer(environmentIdsKey([a])));
  registry.mount(limitsAutoRefreshSetAtom.opened(environmentIdsKey([a])));
  await vi.waitFor(() => expect(state.fresh).toEqual([undefined, false]));
});
