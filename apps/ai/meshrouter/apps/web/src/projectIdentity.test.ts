import { expect, it } from "vite-plus/test";

import { deriveProjectIdentity } from "./projectIdentity";

it("gives a project no colour of its own until a person picks one", () => {
  for (const name of ["Project 1", "example-app", "Docs", "Mesh"]) {
    expect(deriveProjectIdentity(name).color).toBe("gray");
  }
  expect(deriveProjectIdentity("Project 1").monogram).toBe("P1");
});
