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
import { wipeLeftovers } from "../../../meshrouter/apps/web/src/gate/wipe.ts";

// The phone app's sign-in sheet. It can share storage with a signed-in browser, so it leaves none.
const forApp = location.pathname === "/signin/app";
if (!forApp) void wipeLeftovers();

const meta = document.querySelector<HTMLMetaElement>('meta[name="gate-config"]');
const { emulatorUrl, ...options } = JSON.parse(meta?.content ?? "{}") as FirebaseOptions & {
  emulatorUrl?: string;
};
const button = document.querySelector<HTMLButtonElement>("#google");
const failure = document.querySelector<HTMLElement>("#error");

// IndexedDB under the default app name: the app picks up this same user for Firestore.
const auth = initializeAuth(initializeApp(options), {
  persistence: forApp ? inMemoryPersistence : indexedDBLocalPersistence,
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

async function enter(user: User) {
  if (forApp) return enterApp(user);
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
    show(!closed, false);
  }
}

// The app's button already asked for Google, so its sheet goes straight there, once.
const SENT = "gate-app-sent";

button?.addEventListener("click", () => void signIn());
getRedirectResult(auth)
  .then(async (result) => {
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
