import { OLD_CONTEXT_FRAGMENT, OLD_THREAD_LINK } from "@t3tools/contracts/legacyNames";
import { expect, it, vi } from "vite-plus/test";

const setClipboardNames = vi.hoisted(() => vi.fn());
vi.mock("expo", () => ({ requireNativeModule: () => ({ setClipboardNames }) }));

import { composerClipboard } from "./composerClipboard";

it("tells the editor the names other devices and earlier versions copy with", () => {
  composerClipboard();
  expect(setClipboardNames).toHaveBeenCalledWith(`data-${OLD_CONTEXT_FRAGMENT}`, OLD_THREAD_LINK);
});
