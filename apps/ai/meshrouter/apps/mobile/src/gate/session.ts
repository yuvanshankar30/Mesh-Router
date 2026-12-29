import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as Atom from "effect/reactivity/Atom";
import { AppState } from "react-native";

import { appAtomRegistry } from "../state/atom-registry";
import { type ConnectProblem, connectWithCode } from "./connectCode";
import { noticeSignedOut } from "./signedOut";

/** The sign-in gate in front of every computer. The session is a cookie iOS keeps and sends. */
export const GATE_ORIGIN: string = new URL(
  (Constants.expoConfig?.extra?.gateUrl as string | undefined) ?? "https://meshrouter.example.com",
).origin;

/** False in a build nobody gave a web app, which only has the example address. */
export const HAS_GATE_ADDRESS = !/(^|\.)example\.com$/.test(new URL(GATE_ORIGIN).hostname);

const OWNER_KEY = "meshrouter.session-owner";
const COMPUTERS_KEY = "meshrouter.computers";
// Well inside the gate's idle limit: 14 days, or 8 hours for a sign-in from an older app.
const ACTIVE_REPORT_MS = 5 * 60_000;

export type GateSession =
  | { readonly state: "unknown" }
  | { readonly state: "signed-out" }
  | { readonly state: "signed-in"; readonly email: string };

export const gateSessionAtom = Atom.make<GateSession>({ state: "unknown" }).pipe(Atom.keepAlive);

/** Counts changes of session. Each one forgets this phone's computers and their threads. */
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
  if (appAtomRegistry.get(gateSessionAtom).state !== "signed-in") return;
  try {
    if (readKnownComputers() !== known) SecureStore.setItem(COMPUTERS_KEY, known);
  } catch {
    // The Keychain can refuse. Offline computers are then forgotten on the next launch.
  }
}

let computersListed: () => void;
const listedComputers = new Promise<void>((resolve) => {
  computersListed = resolve;
});
/** Called once the saved computers are on their way to the connection registry. */
export const noteComputersListed = () => computersListed();

export const removalAtom = Atom.make<{
  generation: number;
  done: Promise<void>;
  resolve: () => void;
} | null>(null).pipe(Atom.keepAlive);

/** The registry has finished clearing the removed computers, including drafts. */
export function noteComputersRemoved(generation: number) {
  const removal = appAtomRegistry.get(removalAtom);
  if (removal?.generation === generation) {
    removal.resolve();
    appAtomRegistry.set(removalAtom, null);
  }
}

/** A sign-out on this phone: the saved computers go, and their chats and drafts with them. */
async function forgetComputers(): Promise<void> {
  // The registry deletes the chats of the computers it was given. A phone removed while the app
  // was closed hears it at launch, maybe before the saved computers were read.
  if (appAtomRegistry.get(removalAtom)) return;
  appAtomRegistry.set(gateSessionAtom, { state: "unknown" });

  const generation = appAtomRegistry.get(gateSignOutsAtom) + 1;
  let resolve!: () => void;
  const done = new Promise<void>((finish) => {
    resolve = finish;
  });
  appAtomRegistry.set(removalAtom, { generation, done, resolve });
  try {
    await listedComputers;
    await SecureStore.deleteItemAsync(COMPUTERS_KEY);
  } catch (error) {
    checkNumber++;
    noteComputersRemoved(generation);
    throw error;
  }
  appAtomRegistry.set(gateSignOutsAtom, generation);
  appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
}

const isGateUrl = (url: string) => url === GATE_ORIGIN || url.startsWith(`${GATE_ORIGIN}/`);

/** For native uploads, which add no origin: the gate refuses a write that does not name it. */
export const gateOriginHeader = (url: string): Record<string, string> =>
  isGateUrl(url) ? { Origin: GATE_ORIGIN } : {};

/** `send` that names its origin, as a browser does, and notices when the gate has signed us out. */
export const gateFetchWith =
  (send: typeof globalThis.fetch): typeof globalThis.fetch =>
  async (input, init) => {
    const request = typeof input === "object" && "url" in input ? input : undefined;
    const url = request?.url ?? String(input);
    if (!isGateUrl(url)) return send(input, init);
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.set("origin", GATE_ORIGIN);
    const response = await send(input, { ...init, headers });
    if (response.status === 401) {
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      // The gate passes a computer's answers on unchanged, so only its own may delete anything.
      // Parsed, because `/gate/../env/` is a computer's address too.
      if (new URL(url).pathname.startsWith("/gate/")) {
        await noticeSignedOut(body, {
          forget: forgetComputers,
          signOut: () => appAtomRegistry.set(gateSessionAtom, { state: "signed-out" }),
        });
      } else if ((body as { error?: unknown } | null)?.error === "signed_out") {
        void checkGateSession();
      }
    }
    return response;
  };

export const gateFetch = gateFetchWith((input, init) => fetch(input, init));

export const gateRequest = (path: string, body?: Record<string, string>) =>
  gateFetch(`${GATE_ORIGIN}/gate/${path}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    ...(body
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });

let checkNumber = 0;

/** A new session must wait until the registry has dropped the previous phone's data. */
export async function checkGateSession(): Promise<void> {
  const check = ++checkNumber;
  try {
    const response = await gateRequest("session");
    if (!response.ok) return;
    const { email, createdAt } = (await response.json()) as {
      email?: unknown;
      createdAt?: unknown;
    };
    if (check !== checkNumber || typeof email !== "string" || !email) return;
    const owner = JSON.stringify([GATE_ORIGIN, email, createdAt]);
    const previous = appAtomRegistry.get(gateSessionAtom);
    const stored = SecureStore.getItem(OWNER_KEY);
    const activeChanged =
      previous.state === "signed-in" &&
      (previous.email !== email || (stored !== null && stored !== owner));
    const cachedChanged =
      (stored !== owner || previous.state === "signed-out") &&
      SecureStore.getItem(COMPUTERS_KEY) !== null;
    if (activeChanged || cachedChanged) {
      await forgetComputers();
    }
    await appAtomRegistry.get(removalAtom)?.done;
    if (check !== checkNumber) return;
    if (stored !== owner) SecureStore.setItem(OWNER_KEY, owner);
    const current = appAtomRegistry.get(gateSessionAtom);
    if (current.state !== "signed-in" || current.email !== email) {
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

/** Connects this phone with the code from the website. */
export const connectToGate = (
  text: string,
  options: {
    /** What the website calls this phone. */
    readonly name: string;
    readonly signal: AbortSignal;
    readonly onNumber: (number: string) => void;
  },
): Promise<ConnectProblem | null> =>
  connectWithCode(text, options, {
    send: gateRequest,
    newSecret: async () => {
      const verifier = base64Url(btoa(String.fromCharCode(...Crypto.getRandomBytes(32))));
      const challenge = base64Url(
        await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
          encoding: Crypto.CryptoEncoding.BASE64,
        }),
      );
      return { verifier, challenge };
    },
    name: options.name,
    signedIn: async () => {
      await checkGateSession();
      return appAtomRegistry.get(gateSessionAtom).state === "signed-in";
    },
  });

/** `everywhere` ends this person's sessions on all devices. */
export async function signOutOfGate(everywhere: boolean): Promise<void> {
  const response = await gateRequest(everywhere ? "signout-all" : "signout", {});
  // 401: the session had already ended.
  if (!response.ok && response.status !== 401) {
    throw new Error(`Sign out failed with status ${response.status}.`);
  }
  checkNumber++;
  await forgetComputers();
}

let reportedAt = Number.NEGATIVE_INFINITY;

/** Tells the gate a person is here. Nothing else renews the session's idle time. */
export function reportGateActivity(): void {
  const now = Date.now();
  if (now - reportedAt < ACTIVE_REPORT_MS) return;
  if (appAtomRegistry.get(gateSessionAtom).state !== "signed-in") return;
  reportedAt = now;
  gateRequest("active", {}).catch(() => {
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
