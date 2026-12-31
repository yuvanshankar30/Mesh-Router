import { OLD_KEY } from "@meshrouter/contracts/legacyNames";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function getTestWindow(): Window & typeof globalThis {
  const localStorage = createLocalStorageStub();
  const testWindow = {
    localStorage,
  } as Window & typeof globalThis;
  vi.stubGlobal("window", testWindow);
  vi.stubGlobal("localStorage", localStorage);
  return testWindow;
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("clientPersistenceStorage", () => {
  it.each(['{"wordWrap":"invalid"}'])(
    "does not treat invalid saved settings as absent: %s",
    async (value) => {
      const testWindow = getTestWindow();
      testWindow.localStorage.setItem(`${OLD_KEY}:client-settings:v1`, value);
      const { readBrowserClientSettings } = await import("./clientPersistenceStorage");

      expect(() => readBrowserClientSettings()).toThrow(
        expect.objectContaining({
          _tag: "LocalStorageOperationError",
          operation: "decode",
          storageKey: `${OLD_KEY}:client-settings:v1`,
        }),
      );
      expect(testWindow.localStorage.getItem(`${OLD_KEY}:client-settings:v1`)).toBe(value);
    },
  );

  it("turns project folders on once for a browser that saved the old default", async () => {
    const testWindow = getTestWindow();
    testWindow.localStorage.setItem(
      `${OLD_KEY}:client-settings:v1`,
      '{"wordWrap":true,"boringSidebarEnabled":false}',
    );
    const { readBrowserClientSettings, writeBrowserClientSettings } =
      await import("./clientPersistenceStorage");

    const updated = readBrowserClientSettings()!;
    expect(updated).toMatchObject({ wordWrap: true, boringSidebarEnabled: true });
    expect(readBrowserClientSettings()?.boringSidebarEnabled).toBe(true);

    // Turning folders off afterwards is a choice, and it stays.
    writeBrowserClientSettings({ ...updated, boringSidebarEnabled: false });
    expect(readBrowserClientSettings()?.boringSidebarEnabled).toBe(false);
  });
});
