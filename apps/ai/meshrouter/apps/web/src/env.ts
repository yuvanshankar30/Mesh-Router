// Preload installs desktopBridge before web code runs, so module-load detection is reliable.
export const isElectron = typeof window !== "undefined" && window.desktopBridge !== undefined;

// The gate serves this build. A function, so tests can stub the flag the build fixes.
export const isGateApp = () => import.meta.env.VITE_T3_GATE === "1";
