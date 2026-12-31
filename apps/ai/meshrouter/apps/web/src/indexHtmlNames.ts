import * as LegacyNames from "@meshrouter/contracts/legacyNames";

/** Fills `__OLD_KEY__` and the like in index.html, whose first script runs before it could import them. */
export const fillIndexHtmlNames = (html: string): string =>
  html.replace(/__(OLD_[A-Z]+(?:_[A-Z]+)*)__/g, (_, name: string) => {
    const value: unknown = LegacyNames[name as keyof typeof LegacyNames];
    if (typeof value !== "string") throw new Error(`index.html names an unknown ${name}.`);
    return value;
  });
