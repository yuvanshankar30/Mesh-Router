import { OLD_THEME_DEFAULT, OLD_THEME_ROSE } from "@t3tools/contracts/legacyNames";
import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_THEME_IDS, savedThemeId, shownThemeId, themeAttribute } from "./themePalettes.ts";

describe("theme names", () => {
  it("are new where people see them and stay as they were where they are saved", () => {
    expect(BUILT_IN_THEME_IDS).toContain(OLD_THEME_ROSE);
    expect(shownThemeId(OLD_THEME_ROSE)).toBe("rose");
    expect(shownThemeId(OLD_THEME_DEFAULT)).toBe("meshrouter");
    expect(savedThemeId("rose", [])).toBe(OLD_THEME_ROSE);
    expect(savedThemeId(OLD_THEME_ROSE, [])).toBe(OLD_THEME_ROSE);
    expect(savedThemeId("ocean", [])).toBe("ocean");
  });

  it("leave a person's own theme called rose alone", () => {
    expect(savedThemeId("rose", ["rose"])).toBe("rose");
    expect(themeAttribute("rose")).not.toBe(themeAttribute(OLD_THEME_ROSE));
  });
});
