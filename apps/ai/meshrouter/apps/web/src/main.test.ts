import { expect, it, vi } from "vite-plus/test";

const chatRoute = vi.hoisted(() => ({ id: "/_chat" }));
const indexRoute = vi.hoisted(() => ({ id: "/_chat/" }));
const loadRouteChunk = vi.hoisted(() => vi.fn(async () => {}));
const matched = vi.hoisted(() => ({ routes: [] as object[] }));
vi.mock("./appInit", () => ({
  startAppServices: () => ({
    load: async () => {},
    routesById: { "/_chat": chatRoute },
    state: { location: { pathname: "/" } },
    getMatchedRoutes: () => ({ matchedRoutes: matched.routes }),
    loadRouteChunk,
  }),
}));
vi.mock("./AppRoot", () => ({ AppRoot: () => null }));
vi.mock("./i18n/runtime", () => ({ whenLocaleReady: async () => {} }));
vi.mock("react-dom/client", () => ({ default: { createRoot: () => ({ render: () => {} }) } }));

// Boots the entry in a fresh page that shares the tab's sessionStorage, as a reload does.
async function bootThenFailLazyChunk(sessionStorage: Map<string, string>) {
  vi.resetModules();
  const reload = vi.fn().mockName("location.reload");
  const page = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key: string) => sessionStorage.get(key) ?? null,
      setItem: (key: string, value: string) => sessionStorage.set(key, value),
      removeItem: (key: string) => sessionStorage.delete(key),
    },
    location: { reload },
  });
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { getElementById: () => ({}), querySelector: () => null });
  try {
    const { boot } = await import("./bootstrap");
    await boot;
    page.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    return reload;
  } finally {
    vi.unstubAllGlobals();
  }
}

it("reloads only once when a lazy chunk fails after every boot", async () => {
  const sessionStorage = new Map<string, string>();

  expect(await bootThenFailLazyChunk(sessionStorage)).toHaveBeenCalledTimes(1);
  expect(await bootThenFailLazyChunk(sessionStorage)).not.toHaveBeenCalled();
});

it("loads a chat page's chunks without waiting for the route to load", async () => {
  matched.routes = [chatRoute, indexRoute];
  loadRouteChunk.mockClear();
  await bootThenFailLazyChunk(new Map());
  expect(loadRouteChunk.mock.calls).toEqual([[chatRoute], [indexRoute]]);

  matched.routes = [{ id: "/pair" }];
  loadRouteChunk.mockClear();
  await bootThenFailLazyChunk(new Map());
  expect(loadRouteChunk).not.toHaveBeenCalled();
});
