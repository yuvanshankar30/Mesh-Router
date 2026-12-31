import { OLD_DESKTOP_SCHEME } from "@meshrouter/contracts/legacyNames";

// `URL.parse` and `URL.canParse` are missing before Safari 17/18, and client code ships unpolyfilled.
export function parseUrl(value: string, base?: string): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

const APP_LINK_PROTOCOL = new RegExp(`^(?:meshrouter|${OLD_DESKTOP_SCHEME})(?:-[a-z]+)?:$`);

/** Whether a link opens the app: today's scheme, or the one from before. */
export const isAppLinkProtocol = (protocol: string) => APP_LINK_PROTOCOL.test(protocol);

export function isWebUrl(value: string): boolean {
  const protocol = parseUrl(value)?.protocol;
  return protocol === "http:" || protocol === "https:";
}
