import { useEffect, useState } from "react";

import { isGateApp } from "../env";
import { checkedSession, forgetCheckedSession } from "./session";

let signedInEmail: Promise<string | null> | undefined;
// The last answer, so the next mount shows the name in its first frame.
let lastEmail: string | null = null;

const knownEmail = () => lastEmail ?? checkedSession()?.email ?? null;

/** The gate knows who signed in. Fixed for the page's life: signing out reloads it. */
function readSignedInEmail(): Promise<string | null> {
  const known = knownEmail();
  if (known !== null) return Promise.resolve(known);
  signedInEmail ??= globalThis
    .fetch("/gate/session")
    .then(async (response) => {
      if (!response.ok) return null;
      const { email } = (await response.json()) as { email?: unknown };
      lastEmail = typeof email === "string" ? email : null;
      return lastEmail;
    })
    .catch(() => null);
  return signedInEmail;
}

export function forgetAccountName(): void {
  signedInEmail = undefined;
  lastEmail = null;
  forgetCheckedSession();
}

/** "jordan123@example.com" reads "Jordan". */
export function accountName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const name = local.replace(/\d+$/, "") || local;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Who signed in on the website: null until the gate answers, and always without a website. */
export function useAccountName(): { name: string | null; email: string | null } {
  const [email, setEmail] = useState(knownEmail);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- the answer comes from the gate once
  useEffect(() => {
    if (!isGateApp()) return;
    let current = true;
    void readSignedInEmail().then((value) => {
      if (current) setEmail(value);
    });
    return () => {
      current = false;
    };
  }, []);
  return { name: email === null ? null : accountName(email), email };
}
