import { assert, it } from "@effect/vitest";

import { museSignsIn } from "./auth.ts";

it("offers no Muse Code sign-in when an API key is used instead", () => {
  assert.isTrue(museSignsIn({}));
  assert.isFalse(museSignsIn({ META_API_KEY: "fake-key" }));
});
