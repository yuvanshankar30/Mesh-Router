import { useEffect, useState } from "react";

let signedInEmail: Promise<string | null> | undefined;

/** The gate knows who signed in. Fixed for the page's life: signing out reloads it. */
function readSignedInEmail(): Promise<string | null> {
  signedInEmail ??= globalThis
    .fetch("/gate/session")
    .then(async (response) => {
      if (!response.ok) return null;
      const { email } = (await response.json()) as { email?: unknown };
      return typeof email === "string" ? email : null;
    })
    .catch(() => null);
  return signedInEmail;
}

/** "jordan123@example.com" reads "Jordan". */
export function accountName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const name = local.replace(/\d+$/, "") || local;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The signed-in person's name, or null until the gate answers. */
export function useAccountName(): string | null {
  const [email, setEmail] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the answer comes from the gate once
  useEffect(() => {
    let current = true;
    void readSignedInEmail().then((value) => {
      if (current) setEmail(value);
    });
    return () => {
      current = false;
    };
  }, []);
  return email === null ? null : accountName(email);
}
