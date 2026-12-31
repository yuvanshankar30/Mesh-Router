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
/** How long a launch waits for the gate before it opens with the chats this phone has. */
export const LAUNCH_WAIT_MS = 3_000;

export type GateSession =
  | { readonly state: "unknown" }
  | { readonly state: "signed-out" }
  /** `email` is empty until the gate names the person of a sign-in from an older app. */
  | { readonly state: "signed-in"; readonly email: string };

export const gateSessionAtom = Atom.make<GateSession>({ state: "unknown" }).pipe(Atom.keepAlive);

/** Counts changes of session. Each one forgets this phone's computers and their threads. */
export const gateSignOutsAtom = Atom.make(0).pipe(Atom.keepAlive);

export function readKnownComputers(): string | null {
  // Without a website address, computers an earlier build saved would be asked for at the example.
  if (!HAS_GATE_ADDRESS) return null;
  try {
    return SecureStore.getItem(COMPUTERS_KEY);
  } catch {
    // The Keychain can refuse. The app then opens as on its first launch.
    return null;
  }
}
/** Whether this phone holds computers the website listed, whose chats only its person may see. */
export function hasWebsiteComputers(): boolean {
  const known = readKnownComputers();
  return known !== null && known !== "[]";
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

/**
 * Whose computers this phone keeps. `ended` once the gate has said that sign-in is over; `own` are
 * the computers the person had added themselves by then.
 */
type Owner = {
  readonly origin: string;
  /** Empty for the sign-in of an older app, which kept no record of it. */
  readonly email: string;
  readonly ended?: boolean;
  readonly own?: ReadonlyArray<string>;
};

/** The last record of a sign-in here, whichever website it was. */
function readOwnerRecord(): Owner | null {
  const saved = SecureStore.getItem(OWNER_KEY);
  try {
    const owner = JSON.parse(saved ?? "null") as Owner | null;
    return typeof owner?.email === "string" ? owner : null;
  } catch {
    return null;
  }
}

function readOwner(): Owner | null {
  const owner = readOwnerRecord();
  return owner?.origin === GATE_ORIGIN ? owner : null;
}

/** The same, or a nameless one for computers that an older app saved. It wrote no record. */
function readOwnerOrOlder(): Owner | null {
  if (readKnownComputers() !== null && SecureStore.getItem(OWNER_KEY) === null) {
    return { origin: GATE_ORIGIN, email: "" };
  }
  return readOwner();
}

const writeOwner = (owner: Owner) => SecureStore.setItem(OWNER_KEY, JSON.stringify(owner));

let listOwnComputers: (() => Promise<ReadonlyArray<string>>) | undefined;
/** Registered from outside for the same reason as the hook below. */
export const setOwnComputersList = (list: () => Promise<ReadonlyArray<string>>) => {
  listOwnComputers = list;
};

/** Computers added after this are not the ended sign-in's, and stay for the next one. */
async function noteOwnComputers(): Promise<void> {
  const own = await listOwnComputers?.();
  const owner = readOwner();
  if (own && owner?.ended && !owner.own) writeOwner({ ...owner, own });
}

/** A computer removed since the sign-out is not the ended sign-in's when it is added again. */
export function keepOwnComputers(direct: ReadonlyArray<string>): void {
  try {
    const owner = readOwner();
    const own = owner?.own?.filter((id) => direct.includes(id));
    if (own && own.length < owner!.own!.length) writeOwner({ ...owner!, own });
  } catch {
    // The Keychain can refuse. The next change of computers tries again.
  }
}

/** From here on only the gate's answer opens this phone's chats. */
function endOwner(): void {
  try {
    const owner = readOwnerOrOlder();
    if (!owner || owner.ended) return;
    writeOwner({ ...owner, ended: true });
    // Without the list, the next account finds all of them removed.
    noteOwnComputers().catch(() => {});
  } catch {
    // The Keychain can refuse. The gate's next refusal tries again.
  }
}

/**
 * At launch, without an answer from the gate. Nobody else can have signed in here since the last
 * one, so a sign-in that stood then opens with its chats. False when there is none.
 */
function openWithoutAnswer(): boolean {
  if (appAtomRegistry.get(gateSessionAtom).state !== "unknown") return true;
  if (appAtomRegistry.get(removalAtom)) return true;
  try {
    const owner = readKnownComputers() ? readOwnerOrOlder() : null;
    if (!owner || owner.ended) return false;
    appAtomRegistry.set(gateSessionAtom, { state: "signed-in", email: owner.email });
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the person linked this phone to a website: it has computers from one, or a sign-in that
 * has not ended. A phone without a link sends no website anything.
 */
function isLinked(): boolean {
  if (!HAS_GATE_ADDRESS) return false;
  if (readKnownComputers() !== null) return true;
  try {
    const owner = readOwner();
    return owner !== null && !owner.ended;
  } catch {
    return false;
  }
}

/** The questions the app asks by itself, at launch, on return and while it has no answer. */
export function refreshGateSession(): void {
  const { state } = appAtomRegistry.get(gateSessionAtom);
  if (state === "signed-in" || isLinked()) {
    void checkGateSession();
    return;
  }
  if (state === "unknown" && !appAtomRegistry.get(removalAtom)) {
    appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
  }
}

let onOwnerChanged: ((only?: ReadonlyArray<string>) => Promise<void>) | undefined;
/**
 * Runs before another person is signed in, to drop what the last one added. Registered from
 * outside, since what it drops lives in the connection registry, which imports this module.
 */
export const setOwnerChangedHook = (hook: (only?: ReadonlyArray<string>) => Promise<void>) => {
  onOwnerChanged = hook;
};

/** A sign-out on this phone: the saved computers go, and their chats and drafts with them. */
async function forgetComputers(): Promise<void> {
  // The registry deletes the chats of the computers it was given. A phone removed while the app
  // was closed hears it at launch, maybe before the saved computers were read.
  if (appAtomRegistry.get(removalAtom)) return;
  appAtomRegistry.set(gateSessionAtom, { state: "unknown" });
  endOwner();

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
          signOut: () => {
            endOwner();
            appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
          },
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

/**
 * Asks the gate who is signed in. Another person waits until the registry has dropped the data of
 * the one before. The same person, signed in again, keeps their chats and drafts.
 */
export async function checkGateSession(): Promise<void> {
  const check = ++checkNumber;
  const late = setTimeout(openWithoutAnswer, LAUNCH_WAIT_MS);
  const response = await gateRequest("session")
    .catch(() => null)
    .finally(() => clearTimeout(late));
  if (!response?.ok) {
    // A gate that is only unwell is asked again. With no connection, Welcome opens instead.
    if (!openWithoutAnswer() && !response) {
      appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
    }
    return;
  }
  try {
    const { email } = (await response.json()) as { email?: unknown };
    if (check !== checkNumber || typeof email !== "string" || !email) return;
    const previous = appAtomRegistry.get(gateSessionAtom);
    const switched =
      previous.state === "signed-in" && previous.email !== "" && previous.email !== email;
    const saved = readOwner();
    if (
      switched ||
      // No record, or a nameless one: an older app saved these computers. They are kept.
      (SecureStore.getItem(OWNER_KEY) !== null &&
        saved?.email !== "" &&
        saved?.email !== email &&
        SecureStore.getItem(COMPUTERS_KEY) !== null)
    ) {
      await forgetComputers();
    }
    await appAtomRegistry.get(removalAtom)?.done;
    if (check !== checkNumber) return;
    const last = readOwnerRecord();
    const lastEmail = last?.email;
    if (switched || (lastEmail && lastEmail !== email)) {
      // A failure keeps this person out, and the last one on record for the next try. So does a
      // hook nobody set: without it the last person's own computers would stay.
      if (!onOwnerChanged) throw new Error("Nothing removes the last account's computers.");
      await onOwnerChanged(last?.ended ? last.own : undefined);
      if (check !== checkNumber) return;
    }
    const owner = readOwner();
    if (owner?.email !== email || owner.ended) writeOwner({ origin: GATE_ORIGIN, email });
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

/** Drops the website's computers from this phone without asking the website anything. */
export async function leaveWebsite(): Promise<void> {
  checkNumber++;
  await forgetComputers();
}

/**
 * `everywhere` ends this person's sessions on all devices. `beforeForget` runs once the website
 * has accepted, while the app still shows as signed in. It must not throw.
 */
export async function signOutOfGate(
  everywhere: boolean,
  beforeForget?: () => Promise<unknown>,
): Promise<void> {
  const response = await gateRequest(everywhere ? "signout-all" : "signout", {});
  // 401: the session had already ended.
  if (!response.ok && response.status !== 401) {
    throw new Error(`Sign out failed with status ${response.status}.`);
  }
  checkNumber++;
  await beforeForget?.();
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
  // An older app noted a sign-out without the list. What is here now was added before it.
  noteOwnComputers().catch(() => {});
  refreshGateSession();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") refreshGateSession();
  });
  return () => subscription.remove();
}
