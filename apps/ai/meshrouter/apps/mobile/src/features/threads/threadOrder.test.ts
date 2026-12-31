import { expect, it } from "vite-plus/test";

import { arrangementDropSection, showsArrangementSection } from "./threadOrder";

it("leaves out the heading of a group with nothing pinned or snoozed", () => {
  expect(showsArrangementSection("pinned", 0)).toBe(false);
  expect(showsArrangementSection("snoozed", 0)).toBe(false);
  expect(showsArrangementSection("pinned", 1)).toBe(true);
  expect(showsArrangementSection("active", 0)).toBe(true);
  expect(showsArrangementSection("settled", 0)).toBe(true);
});

it("splits the first heading between Pinned and Active when nothing is pinned yet", () => {
  const drop = (section: string, y: number, row: { offset?: number; thread?: object } = {}) =>
    arrangementDropSection({ section, offset: 0, height: 40, ...row }, y);
  expect(drop("active", 19)).toBe("pinned");
  expect(drop("active", 20)).toBe("active");
  expect(drop("active", 101, { offset: 100 })).toBe("active");
  expect(drop("active", 1, { thread: {} })).toBe("active");
  expect(drop("settled", 1)).toBe("settled");
});
