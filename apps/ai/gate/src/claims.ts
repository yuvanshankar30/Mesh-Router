import type { JWTPayload } from "jose";
import { ALLOWED_EMAILS, LIMITS } from "./config.ts";

export function allowedEmail(email: unknown): string | null {
  // ASCII first: some non-ASCII letters lowercase into ASCII ones.
  if (typeof email !== "string" || !/^[\x21-\x7e]+$/.test(email)) return null;
  const lower = email.toLowerCase();
  return ALLOWED_EMAILS.includes(lower) ? lower : null;
}

/** What a device calls itself, safe to show as plain text: no control or invisible characters. */
export function deviceName(name: string): string {
  return [...name.replace(/\p{C}/gu, "").trim()].slice(0, 40).join("") || "Device";
}

/** The checks on a token whose signature (if any) has been dealt with. */
export function checkClaims(payload: JWTPayload, projectId: string): string | null {
  const now = Math.floor(Date.now() / 1000);
  const { iss, aud, sub, exp, iat, auth_time, email, email_verified, firebase } =
    payload as JWTPayload & Record<string, unknown>;
  if (iss !== `https://securetoken.google.com/${projectId}` || aud !== projectId) return null;
  if (typeof sub !== "string" || sub === "") return null;
  if (typeof exp !== "number" || exp <= now) return null;
  if (typeof iat !== "number" || iat > now + LIMITS.clockSkewSeconds) return null;
  if (
    typeof auth_time !== "number" ||
    auth_time > now + LIMITS.clockSkewSeconds ||
    now - auth_time > LIMITS.authAgeSeconds
  )
    return null;
  if (email_verified !== true) return null;
  const provider = (firebase as { sign_in_provider?: unknown } | undefined)?.sign_in_provider;
  if (provider !== "google.com") return null;
  return allowedEmail(email);
}
