import { expect, it } from "vite-plus/test";

import { arrangementDropSection, showsArrangementSection } from "./threadOrder";

it("leaves out the heading of a group with nothing pinned or snoozed", () => {
  expect(showsArrangementSection("pinned", 0)).toBe(false);
  expect(showsArrangementSection("snoozed", 0)).toBe(false);
  expect(showsArrangementSection("pinned", 1)).toBe(true);
  expect(showsArrangementSection("active", 0)).toBe(true);
  expect(showsArrangementSection("settled", 0)).toBe(true);
});

it("pins a chat dropped on the first heading when nothing is pinned yet", () => {
  expect(arrangementDropSection({ section: "active", offset: 0 })).toBe("pinned");
  expect(arrangementDropSection({ section: "active", offset: 100 })).toBe("active");
  expect(arrangementDropSection({ section: "active", offset: 0, thread: {} })).toBe("active");
  expect(arrangementDropSection({ section: "settled", offset: 0 })).toBe("settled");
});
