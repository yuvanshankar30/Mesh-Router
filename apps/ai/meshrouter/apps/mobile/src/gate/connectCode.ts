import { msg } from "gt-react-native";

/** The website's QR code and Copy code button both give `MR-` and the gate's one-time code. */
const CODE = /^MR-([A-Za-z0-9_-]{43})$/;
const ASK_EVERY_MS = 2_000;
// The gate ends a code 5 minutes after the website made it, so this is never too early.
const GIVE_UP_MS = 5 * 60_000;

export const CONNECT_PROBLEMS = {
  badCode: msg("That code was used or is too old. Get a new one."),
  notCode: msg("That isn't a MeshRouter code."),
  offline: msg("No connection. Try again."),
  tooMany: msg("Too many tries. Wait a minute."),
  oldGate: msg("Update your website first, then try again."),
  noCamera: msg("MeshRouter can't use the camera. Allow it in Settings, or paste the code."),
};

export type ConnectProblem = keyof typeof CONNECT_PROBLEMS;

export const readConnectCode = (text: string): string | null =>
  CODE.exec(text.replace(/\s/g, ""))?.[1] ?? null;

const problemFor = (status: number): ConnectProblem => {
  if (status === 403) return "badCode";
  if (status === 429) return "tooMany";
  // A gate from before codes does not know these addresses.
  if (status === 401 || status === 404) return "oldGate";
  return "offline";
};

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

/** What connecting needs from the phone and the gate. */
export interface ConnectingPhone {
  /** A POST to `/gate/<path>` with this phone's cookie. */
  readonly send: (path: string, body: Record<string, string>) => Promise<Response>;
  /** A secret made here and the hash of it that the gate may see. */
  readonly newSecret: () => Promise<{ readonly verifier: string; readonly challenge: string }>;
  readonly name: string;
  /** Asks the gate who is signed in now. */
  readonly signedIn: () => Promise<boolean>;
}

/**
 * Claims the code, then waits for the person to choose Connect on the website. The secret made
 * here never leaves the phone before that, so only this phone can finish. Null when the phone is
 * connected or `signal` stopped it.
 */
export async function connectWithCode(
  text: string,
  options: { readonly signal: AbortSignal; readonly onNumber: (number: string) => void },
  phone: ConnectingPhone,
): Promise<ConnectProblem | null> {
  const { signal } = options;
  const code = readConnectCode(text);
  if (!code) return "notCode";
  const { verifier, challenge } = await phone.newSecret();
  let number: unknown;
  try {
    const claim = await phone.send("app/connect", { code, challenge, name: phone.name });
    if (signal.aborted) return null;
    if (!claim.ok) return problemFor(claim.status);
    number = ((await claim.json()) as { number?: unknown }).number;
  } catch {
    return "offline";
  }
  if (typeof number !== "string" && typeof number !== "number") return "offline";
  if (signal.aborted) return null;
  options.onNumber(String(number).padStart(4, "0"));

  const deadline = Date.now() + GIVE_UP_MS;
  while (true) {
    await pause(ASK_EVERY_MS, signal);
    if (signal.aborted) return null;
    if (Date.now() >= deadline) return "badCode";
    let status: number;
    try {
      ({ status } = await phone.send("app/connect/finish", { code, verifier }));
    } catch {
      continue;
    }
    if (status === 204) break;
    if (status === 401 || status === 403 || status === 404) return problemFor(status);
  }
  // The code is used up and the cookie saved, so one unanswered question must not end this.
  // Cancel, even while the gate was answering, keeps no session nobody wants.
  const signOut = () => phone.send("signout", {}).catch(() => {});
  while (!signal.aborted) {
    const signedIn = await phone.signedIn();
    if (signal.aborted) {
      await signOut();
      // That answer may have said signed in: ask again, so the phone does not look connected.
      await phone.signedIn();
      return null;
    }
    if (signedIn) return null;
    if (Date.now() >= deadline) return "offline";
    await pause(ASK_EVERY_MS, signal);
  }
  await signOut();
  return null;
}

/**
 * Welcome goes away. Signing in replaces the whole app, Welcome too, and that is not Cancel:
 * stopping then would sign the phone out again.
 */
export function leaveConnecting(attempt: AbortController | null, signedIn: boolean): void {
  if (!signedIn) attempt?.abort();
}
