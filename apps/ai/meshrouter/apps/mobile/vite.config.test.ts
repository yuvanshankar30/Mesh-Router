import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import config from "./vite.config.ts";

// An iPhone build leaves packages here, and some bring tests of their own.
it.each(["ios", "android"])("leaves tests in the generated %s folder alone", (folder) => {
  const unit = config.test?.projects?.flatMap((project) =>
    typeof project === "object" && "test" in project && project.test?.name === "unit"
      ? [project.test]
      : [],
  )[0];
  const picks = (file: string) =>
    unit?.include?.some((glob) => NodePath.matchesGlob(file, glob)) === true &&
    unit.exclude?.some((glob) => NodePath.matchesGlob(file, glob)) !== true;
  expect(picks("app.config.test.ts")).toBe(true);
  expect(picks(`${folder}/build/SourcePackages/checkouts/package/test/one.test.ts`)).toBe(false);
});
