import { beforeEach, expect, it } from "vite-plus/test";

import type { DictationOutcome } from "../../native/meshrouterDictation.types";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  draftChanged,
  forgetPlainWords,
  landPlainWords,
  notePlainWords,
  plainWordsAtom,
  plainWordsFor,
} from "./plainWords";

const plain: DictationOutcome = {
  ok: true,
  text: "um hello",
  heard: "um hello",
  plainBecause: "cleanupSlow",
  totalMs: 900,
};

const shown = (ownerKey: string, draft: string) =>
  plainWordsFor(appAtomRegistry.get(plainWordsAtom), ownerKey, draft);

beforeEach(forgetPlainWords);

it("shows only in the box that took the words, and says it once", () => {
  notePlainWords(plain, "formal");
  expect(shown("a", "um hello")).toBeNull();
  expect(landPlainWords("a", "um hello")).toBe("cleanupSlow");
  expect(landPlainWords("a", "um hello")).toBeNull();
  expect(shown("a", "um hello")).toBe("cleanupSlow");
  expect(shown("b", "um hello")).toBeNull();
});

it("is over once that draft is sent or typed in, and stays over", () => {
  notePlainWords(plain, "formal");
  landPlainWords("a", "um hello");
  draftChanged("b", "another box");
  expect(shown("a", "um hello")).toBe("cleanupSlow");
  draftChanged("a", "");
  draftChanged("a", "um hello");
  expect(shown("a", "um hello")).toBeNull();
});

it("stays quiet for Exact words, cleaned text and failures, and drops an older note", () => {
  const quiet = [
    [plain, "exact"],
    [{ ok: true, text: "Hello.", heard: "hello", totalMs: 800 }, "formal"],
    [{ ok: false, problem: "offline" }, "formal"],
  ] as const;
  for (const [outcome, tone] of quiet) {
    notePlainWords(plain, "formal");
    notePlainWords(outcome, tone);
    expect(landPlainWords("a", "Hello.")).toBeNull();
  }
});
