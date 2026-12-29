import { type FirebaseOptions, initializeApp } from "firebase/app";
import {
  browserPopupRedirectResolver,
  connectAuthEmulator,
  GoogleAuthProvider,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from "firebase/auth";
import { QrCode } from "../../../meshrouter/packages/shared/src/qrCode.ts";
import { sessionJustEnded, wipeLeftovers } from "../../../meshrouter/apps/web/src/gate/wipe.ts";

// The phone app's sign-in sheet. It can share storage with a signed-in browser, so it leaves none.
const forApp = location.pathname === "/signin/app";
// A signed-in browser letting an iPhone or a Mac app in. The web app's own data must stay.
const forDevice = location.pathname === "/signin/connect";
const plain = !forApp && !forDevice;
if (plain) void wipeLeftovers();
const ended = document.querySelector<HTMLElement>("#ended");
if (ended && plain) ended.hidden = !sessionJustEnded();

const meta = document.querySelector<HTMLMetaElement>('meta[name="gate-config"]');
const { emulatorUrl, ...options } = JSON.parse(meta?.content ?? "{}") as FirebaseOptions & {
  emulatorUrl?: string;
};
const button = document.querySelector<HTMLButtonElement>("#google");
const failure = document.querySelector<HTMLElement>("#error");

// IndexedDB under the default app name: the app finds this same user to sign them out.
const auth = initializeAuth(initializeApp(options), {
  persistence: plain ? indexedDBLocalPersistence : inMemoryPersistence,
  popupRedirectResolver: browserPopupRedirectResolver,
});
if (emulatorUrl) connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

function show(failed: boolean, busy: boolean) {
  if (failure) failure.hidden = !failed;
  if (button) button.disabled = busy;
}

const post = (path: string, body: Record<string, string>) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function enterApp(user: User) {
  const response = await post("/gate/app/code", {
    idToken: await user.getIdToken(true),
    challenge: new URLSearchParams(location.search).get("challenge") ?? "",
  });
  await signOut(auth);
  show(!response.ok, false);
  if (!response.ok) return;
  const { code } = (await response.json()) as { code: string };
  location.replace(`meshrouter://signin?code=${encodeURIComponent(code)}`);
}

const element = (id: string) => document.querySelector<HTMLElement>(`#${id}`);

/** Shows one step of the connect page: its texts, and only the named parts. */
function step(text: string, hint: string, ...parts: string[]) {
  for (const id of ["qr", "copy", "google", "choice"]) {
    const part = element(id);
    // An SVG element has no `hidden` property.
    part?.toggleAttribute("hidden", !parts.includes(id));
  }
  for (const [id, value] of [
    ["step", text],
    ["hint", hint],
  ] as const) {
    const line = element(id);
    if (!line) continue;
    line.textContent = value;
    line.hidden = value === "";
  }
  show(false, false);
}

function fail(text: string) {
  if (failure) failure.textContent = text;
  show(true, false);
}

const OFFLINE = "No connection. Try again.";
const POLL_MS = 2000;

interface CodeState {
  state: "none" | "open" | "waiting" | "approved";
  name: string | null;
  number: string | null;
}
let deviceCode = "";
let shown: CodeState = { state: "none", name: null, number: null };
let timer: ReturnType<typeof setTimeout> | undefined;

function start(text: string, label: string) {
  clearTimeout(timer);
  deviceCode = "";
  shown = { state: "none", name: null, number: null };
  if (button) button.textContent = label;
  step(text, "", "google");
}
const askGoogle = () => start("First, show that it's you.", "Continue with Google");
const expired = () => start("This code has expired.", "New code");

function drawCode(text: string) {
  const qr = QrCode.encodeText(text, QrCode.Ecc.MEDIUM);
  const make = (name: string, attributes: Record<string, string>) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const side = String(qr.size + 8);
  let d = "";
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const svg = document.querySelector("#qr");
  svg?.setAttribute("viewBox", `0 0 ${side} ${side}`);
  svg?.replaceChildren(
    make("rect", { width: side, height: side, fill: "#fff" }),
    make("path", { d, fill: "#000", "shape-rendering": "crispEdges" }),
  );
}

const readCode = async (): Promise<CodeState | null> => {
  const response = await fetch("/gate/devices/code", { cache: "no-store" });
  if (response.ok) return (await response.json()) as CodeState;
  // Signed out, or a connected app's own session: neither may let a device in.
  if (response.status === 401 || response.status === 403) location.replace("/");
  return null;
};

/** The gate names the device as it likes to be called, so it is only ever shown as text. */
function follow(next: CodeState) {
  if (next.state === "waiting") {
    if (shown.number !== next.number)
      step(
        `${next.name} shows ${next.number}. Connect it?`,
        "Only if your own device shows this number.",
        "choice",
      );
  } else if (next.state === "approved") {
    clearTimeout(timer);
    shown = next;
    step(`Approved. ${next.name} connects in a moment.`, "");
    return;
  } else if (next.state === "none" || shown.state === "waiting") return expired();
  shown = next;
  watchCode();
}

function watchCode() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const from = shown;
    const next = await readCode().catch(() => null);
    // The person may have chosen something while this was on its way.
    if (from !== shown) return;
    if (next) follow(next);
    else watchCode();
  }, POLL_MS);
}

async function enterDevice(user: User) {
  const response = await post("/gate/devices/code", { idToken: await user.getIdToken(true) });
  await signOut(auth);
  if (response.status === 401) return location.replace("/");
  if (response.status === 429) return fail("Too many tries. Wait a minute.");
  if (!response.ok) return fail("Couldn't sign you in.");
  const { code } = (await response.json()) as { code: string };
  deviceCode = `MR-${code}`;
  drawCode(deviceCode);
  if (copy) copy.textContent = "Copy code";
  step(
    "On your iPhone, open MeshRouter and tap Scan website code. For a Mac, copy the code and paste it in the app.",
    "It works once, for 5 minutes. Don't share it.",
    "qr",
    "copy",
  );
  shown = { state: "open", name: null, number: null };
  watchCode();
}

async function approve() {
  const { name, number } = shown;
  if (!number) return;
  clearTimeout(timer);
  // An answer still on its way is about the time before this click.
  shown = { ...shown };
  const response = await post("/gate/devices/approve", { number }).catch(() => null);
  if (response?.status === 401) return location.replace("/");
  if (response?.status === 403) return expired();
  if (response?.ok) return follow({ state: "approved", name, number });
  fail(OFFLINE);
  watchCode();
}

async function enter(user: User) {
  if (forApp) return enterApp(user);
  if (forDevice) return enterDevice(user);
  const response = await post("/gate/signin", { idToken: await user.getIdToken(true) });
  if (response.status === 204) {
    if (location.pathname.startsWith("/signin")) location.replace("/");
    else location.reload();
    return;
  }
  if (response.status === 403) await signOut(auth);
  show(true, false);
}

const code = (error: unknown) => (error as { code?: string } | null)?.code;

async function signIn() {
  show(false, true);
  try {
    await enter((await signInWithPopup(auth, provider)).user);
  } catch (error) {
    if (
      code(error) === "auth/popup-blocked" ||
      code(error) === "auth/operation-not-supported-in-this-environment"
    ) {
      await signInWithRedirect(auth, provider).catch(() => show(true, false));
      return;
    }
    const closed =
      code(error) === "auth/popup-closed-by-user" || code(error) === "auth/cancelled-popup-request";
    if (failure) failure.textContent = "Couldn't sign you in.";
    show(!closed, false);
  }
}

// The app's button already asked for Google, so its sheet goes straight there, once.
const SENT = "gate-app-sent";

button?.addEventListener("click", () => void signIn());
element("approve")?.addEventListener("click", () => void approve());
element("cancel")?.addEventListener("click", askGoogle);
const copy = element("copy");
copy?.addEventListener("click", async () => {
  await navigator.clipboard.writeText(deviceCode);
  copy.textContent = "Copied";
});
if (forDevice) askGoogle();
const opened = forDevice ? readCode().catch(() => null) : null;
getRedirectResult(auth)
  .then(async (result) => {
    if (forDevice && !result) {
      const current = await opened;
      // Opened again while a device waits. An open code cannot be shown a second time.
      if (current?.state === "waiting") follow(current);
      return;
    }
    if (!result) {
      if (!forApp || sessionStorage.getItem(SENT)) return;
      sessionStorage.setItem(SENT, "1");
      show(false, true);
      return signInWithRedirect(auth, provider);
    }
    show(false, true);
    await enter(result.user);
  })
  .catch(() => show(true, false));
