import { describe, expect, it } from "@effect/vitest";
import { BearerConnectionCredential, CredentialStore } from "@meshrouter/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("../state/thread-triage-outbox-storage", () => ({
  mobileThreadTriageOutboxStore: {},
}));

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import { CONNECTION_CATALOG_KEY, LEGACY_CONNECTIONS_KEY, make } from "./catalog-store";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";
import { layer as storageLayer } from "./storage";

function makeStorage(initial: Readonly<Record<string, string>>) {
  const values = new Map(Object.entries(initial));
  const deleted: Array<string> = [];
  const storage = MobileSecureStorage.MobileSecureStorage.of({
    getItem: (key) => Effect.sync(() => values.get(key) ?? null),
    setItem: (key, value) =>
      Effect.sync(() => {
        values.set(key, value);
      }),
    removeItem: (key) =>
      Effect.sync(() => {
        deleted.push(key);
        values.delete(key);
      }),
  });
  return { deleted, storage, values };
}

describe("mobile connection catalog storage", () => {
  it.effect("falls back to valid legacy data when the current catalog is corrupt", () =>
    Effect.gen(function* () {
      const memory = makeStorage({
        [CONNECTION_CATALOG_KEY]: "{not-json",
        [LEGACY_CONNECTIONS_KEY]: JSON.stringify({
          connections: [
            {
              environmentId: "legacy-environment",
              environmentLabel: "Legacy",
              pairingUrl: "https://legacy.example.test/pair",
              displayUrl: "https://legacy.example.test",
              httpBaseUrl: "https://legacy.example.test",
              wsBaseUrl: "wss://legacy.example.test",
              bearerToken: "legacy-token",
              authenticationMethod: "bearer",
            },
          ],
        }),
      });
      const catalog = yield* make().pipe(
        Effect.provideService(MobileSecureStorage.MobileSecureStorage, memory.storage),
      );

      expect((yield* catalog.read).targets).toHaveLength(1);
      expect(memory.deleted).toEqual([CONNECTION_CATALOG_KEY, LEGACY_CONNECTIONS_KEY]);

      yield* catalog.update((document) => document);
      expect(memory.values.has(CONNECTION_CATALOG_KEY)).toBe(true);
      expect(memory.values.has(LEGACY_CONNECTIONS_KEY)).toBe(false);
    }),
  );

  it.effect("writes a credential only when it changes", () => {
    const memory = makeStorage({});
    let writes = 0;
    const storage = MobileSecureStorage.MobileSecureStorage.of({
      ...memory.storage,
      setItem: (key, value) =>
        Effect.suspend(() => {
          writes += 1;
          return memory.storage.setItem(key, value);
        }),
    });
    return Effect.gen(function* () {
      const credentials = yield* CredentialStore.ConnectionCredentialStore;
      const first = () => new BearerConnectionCredential({ token: "one" });
      yield* credentials.put("computer-a", first());
      yield* credentials.put("computer-b", first());
      expect(writes).toBe(2);

      yield* credentials.put("computer-a", first());
      yield* credentials.put("computer-b", first());
      expect(writes).toBe(2);

      yield* credentials.put("computer-a", new BearerConnectionCredential({ token: "two" }));
      expect(writes).toBe(3);
    }).pipe(
      Effect.provide(
        storageLayer.pipe(
          Layer.provide(Layer.succeed(MobileSecureStorage.MobileSecureStorage, storage)),
        ),
      ),
    );
  });
});
