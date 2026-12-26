import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import * as Atom from "effect/reactivity/Atom";
import { AppState } from "react-native";

import { appAtomRegistry } from "../state/atom-registry";

/** The sign-in gate in front of every computer. The session is a cookie iOS keeps and sends. */
export const GATE_ORIGIN: string = new URL(
  (Constants.expoConfig?.extra?.gateUrl as string | undefined) ?? "https://meshrouter.example.com",
).origin;

const COMPUTERS_KEY = "meshrouter.computers";
const CALLBACK_URL = "meshrouter://signin";
// Well inside the gate's 8 idle hours.
const ACTIVE_REPORT_MS = 5 * 60_000;

export type GateSession =
  | { readonly state: "unknown" }
  | { readonly state: "signed-out" }
  | { readonly state: "signed-in"; readonly email: string };

export const gateSessionAtom = Atom.make<GateSession>({ state: "unknown" }).pipe(Atom.keepAlive);

/** Counts explicit sign-outs. Each one forgets this phone's computers and their threads. */
export const gateSignOutsAtom = Atom.make(0).pipe(Atom.keepAlive);

export function readKnownComputers(): string | null {
  try {
    return SecureStore.getItem(COMPUTERS_KEY);
  } catch {
    // The Keychain can refuse. The app then opens as on its first launch.
    return null;
  }
}
export function writeKnownComputers(known: string): void {
  try {
    if (readKnownComputers() !== known) SecureStore.setItem(COMPUTERS_KEY, known);
  } catch {
    // The Keychain can refuse. Offline computers are then forgotten on the next launch.
  }
}

const isGateUrl = (url: string) => url === GATE_ORIGIN || url.startsWith(`${GATE_ORIGIN}/`);

/** `fetch` that names its origin, as a browser does, and notices when the gate has signed us out. */
export const gateFetch: typeof globalThis.fetch = async (input, init) => {
  const request = typeof input === "object" && "url" in input ? input : undefined;
  const url = request?.url ?? String(input);
  if (!isGateUrl(url)) return fetch(input, init);
  const headers = new Headers(init?.headers ?? request?.headers);
  headers.set("origin", GATE_ORIGIN);
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401) {
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if ((body as { error?: unknown } | null)?.error === "signed_out") {
      appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
    }
  }
  return response;
};

const gate = (path: string, body?: Record<string, string>) =>
  gateFetch(`${GATE_ORIGIN}/gate/${path}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    ...(body
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });

/** Asks the gate who is signed in. Offline, a phone that has computers keeps showing them. */
export async function checkGateSession(): Promise<void> {
  try {
    const response = await gate("session");
    if (!response.ok) return;
    const { email } = (await response.json()) as { email: string };
    const previous = appAtomRegistry.get(gateSessionAtom);
    if (previous.state !== "signed-in" || previous.email !== email) {
      appAtomRegistry.set(gateSessionAtom, { state: "signed-in", email });
    }
  } catch {
    if (appAtomRegistry.get(gateSessionAtom).state === "unknown" && !readKnownComputers()) {
      appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
    }
  }
}

const base64Url = (base64: string) =>
  base64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/**
 * Google sign-in on the gate's own page, in the system's sign-in sheet. The page returns a
 * one-time code that only works with the secret made here. False when the person closed the sheet.
 */
export async function signInToGate(): Promise<boolean> {
  const bytes = Crypto.getRandomBytes(32);
  const verifier = base64Url(btoa(String.fromCharCode(...bytes)));
  const challenge = base64Url(
    await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
      encoding: Crypto.CryptoEncoding.BASE64,
    }),
  );
  const result = await WebBrowser.openAuthSessionAsync(
    `${GATE_ORIGIN}/signin/app?challenge=${challenge}`,
    CALLBACK_URL,
  );
  if (result.type !== "success") return false;
  const code = new URL(result.url).searchParams.get("code");
  if (!code) throw new Error("The sign-in page returned no code.");
  const response = await gate("app/session", { code, verifier });
  if (!response.ok) throw new Error(`Sign in failed with status ${response.status}.`);
  await checkGateSession();
  if (appAtomRegistry.get(gateSessionAtom).state !== "signed-in") {
    throw new Error("The session could not be saved.");
  }
  return true;
}

/** `everywhere` ends every session on every device, for both allowed accounts. */
export async function signOutOfGate(everywhere: boolean): Promise<void> {
  const response = await gate(everywhere ? "signout-all" : "signout", {});
  // 401: the session had already ended.
  if (!response.ok && response.status !== 401) {
    throw new Error(`Sign out failed with status ${response.status}.`);
  }
  await SecureStore.deleteItemAsync(COMPUTERS_KEY);
  appAtomRegistry.update(gateSignOutsAtom, (count) => count + 1);
  appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
}

let reportedAt = Number.NEGATIVE_INFINITY;

/** Tells the gate a person is here. Nothing else renews the session's idle time. */
export function reportGateActivity(): void {
  const now = Date.now();
  if (now - reportedAt < ACTIVE_REPORT_MS) return;
  if (appAtomRegistry.get(gateSessionAtom).state !== "signed-in") return;
  reportedAt = now;
  gate("active", {}).catch(() => {
    reportedAt = Number.NEGATIVE_INFINITY;
  });
}

export function installGateSession(): () => void {
  void checkGateSession();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") void checkGateSession();
  });
  return () => subscription.remove();
}
