import { assert, it } from "@effect/vitest";

import { sessionTypeChoices } from "./sessionTypes.ts";

it("keeps a chosen file in the list, and calls it missing only once the server answered", () => {
  const id = "project:our review";
  assert.deepEqual(
    sessionTypeChoices([], null).map((choice) => choice.value),
    ["normal", "plan", "implement", "research", "orchestrate"],
  );
  const loading = sessionTypeChoices(undefined, id).at(-1);
  assert.equal(loading?.label, "our review");
  assert.isUndefined(loading?.missing);
  assert.isTrue(sessionTypeChoices([], id).at(-1)?.missing);
  const listed = sessionTypeChoices([{ id, name: "Our review", source: "project" }], id);
  assert.lengthOf(listed, 6);
  assert.equal(listed.at(-1)?.label, "Our review");
});
