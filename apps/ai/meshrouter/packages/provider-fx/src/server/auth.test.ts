import { assert, it } from "@effect/vitest";

import { fxSignsIn } from "./auth.ts";

it("offers no fx sign-in when an API key is used instead", () => {
  assert.isTrue(fxSignsIn({}));
  assert.isFalse(fxSignsIn({ AI_GATEWAY_API_KEY: "fake-key" }));
});
