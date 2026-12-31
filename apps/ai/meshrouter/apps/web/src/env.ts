// Preload installs desktopBridge before web code runs, so module-load detection is reliable.
export const isElectron = typeof window !== "undefined" && window.desktopBridge !== undefined;

// The gate serves this page: it adds the tag. A function, so tests can stub the flag instead.
export const isGateApp = () =>
  import.meta.env.VITE_MESH_GATE === "1" ||
  (typeof document !== "undefined" &&
    Boolean(document.head?.querySelector('meta[name="meshrouter-gate"][content="1"]')));
