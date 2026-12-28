import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

import { createFakeMeshRouterDictation } from "./meshrouterDictation.fake";
import { TONES } from "./meshrouterDictation.types";
import { DICTATION_MODULE, dictationIds, KEYBOARD_CLASS } from "./meshrouterDictationNames";

const read = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
const engine = "../../modules/meshrouter-dictation/ios/Engine";

it("uses the names Swift uses", () => {
  const names = read(`${engine}/DictationNames.swift`);
  const ids = dictationIds("app");
  expect(names).toContain(`keyboardSuffix = "${ids.keyboard.slice(3)}"`);
  expect(names).toContain(`watchSuffix = "${ids.watch.slice(3)}"`);
  expect(names).toContain(`appGroupPrefix = "${ids.appGroup.slice(0, -3)}"`);
  expect(read("../../modules/meshrouter-dictation/ios/DictationModule.swift")).toContain(
    `Name("${DICTATION_MODULE}")`,
  );
  expect(read("../../../keyboard/Sources/KeyboardViewController.swift")).toContain(
    `@objc(${KEYBOARD_CLASS})`,
  );
});

it("lists Swift's tones in the same order", () => {
  const tones = read(`${engine}/DictationTypes.swift`).split("enum Tone")[1]!.split("\n}")[0]!;
  const cases = [...tones.matchAll(/^ *case (.+)$/gm)].flatMap((line) => line[1]!.split(", "));
  expect(cases).toEqual([...TONES]);
});

it("starts the fake without a key and reports changes", async () => {
  const dictation = createFakeMeshRouterDictation();
  const seen: string[] = [];
  dictation.addListener("onChange", () => seen.push("change"));
  expect((await dictation.getState()).key).toBe("none");
  await dictation.saveKey("any");
  expect((await dictation.getState()).key).toBe("saved");
  expect(seen).toEqual(["change"]);
});
