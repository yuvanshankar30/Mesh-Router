/* oxlint-disable meshrouter/no-mock-soup-in-tests -- one pure rule is under test; the hook beside it reads native storage */
import { expect, it, vi } from "vite-plus/test";

import { resolveGroupByProject } from "./use-thread-list-shelf-preferences";

vi.mock("../../state/preferences", () => ({}));
vi.mock("../../state/use-atom-command", () => ({}));
vi.mock("../layout/workspace/usePhoneChatList", () => ({}));

it("groups by project everywhere but on a phone, until someone chooses", () => {
  expect(resolveGroupByProject(undefined, true)).toBe(false);
  expect(resolveGroupByProject(undefined, false)).toBe(true);
  expect(resolveGroupByProject(true, true)).toBe(true);
  expect(resolveGroupByProject(false, false)).toBe(false);
});
