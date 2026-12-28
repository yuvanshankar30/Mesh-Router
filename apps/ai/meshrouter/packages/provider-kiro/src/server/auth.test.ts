import { assert, it } from "@effect/vitest";

import { kiroSignsIn } from "./auth.ts";

it("offers no Kiro sign-in when an API key is used instead", () => {
  assert.isTrue(kiroSignsIn({}));
  assert.isFalse(kiroSignsIn({ KIRO_API_KEY: "fake-key" }));
});
