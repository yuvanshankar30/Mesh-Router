import { OLD_DESKTOP_SCHEME } from "@meshrouter/contracts/legacyNames";
import { describe, expect, it } from "vite-plus/test";

import { resolveClerkSignInProps } from "./authRedirect";

describe("resolveClerkSignInProps", () => {
  it("removes a Clerk virtual pathname and callback params while preserving the desktop route", () => {
    expect(
      resolveClerkSignInProps(
        `${OLD_DESKTOP_SCHEME}://app/CLERK-ROUTER/VIRTUAL/sign-up?__clerk_status=complete#/settings/connections`,
        true,
      ),
    ).toEqual({
      forceRedirectUrl: `${OLD_DESKTOP_SCHEME}://app/#/settings/connections`,
      signUpForceRedirectUrl: `${OLD_DESKTOP_SCHEME}://app/#/settings/connections`,
    });
  });
});
