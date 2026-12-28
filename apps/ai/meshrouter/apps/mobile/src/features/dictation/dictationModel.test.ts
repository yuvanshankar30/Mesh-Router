import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import { createFakeMeshRouterDictation } from "../../native/meshrouterDictation.fake";
import {
  DEFAULT_DICTATION_SETTINGS,
  LONGEST_OWN_INSTRUCTIONS,
  TONES,
} from "../../native/meshrouterDictation.types";
import {
  CLEAN_TONE_STARTER,
  DICTATION_LANGUAGES,
  TONE_OPTIONS,
  clampOwnInstructions,
  dictationChecklist,
  dictationLanguages,
  formatDictationDuration,
  formatWordsText,
  parseWordsText,
  saveDictationKey,
  saveDictationSettings,
  setDictationHistoryEnabled,
  signingExpiry,
  tryItOutcome,
} from "./dictationModel";

describe("dictationModel", () => {
  it("lists tones with Formal first and as the default", () => {
    expect(TONE_OPTIONS.map((option) => option.value)).toEqual([...TONES]);
    expect(TONE_OPTIONS[0]?.value).toBe("formal");
    expect(DEFAULT_DICTATION_SETTINGS.tone).toBe("formal");
    expect(DEFAULT_DICTATION_SETTINGS.keepsHistory).toBe(false);
  });

  it("offers the 29 languages the engine can name, each once", () => {
    const codes = DICTATION_LANGUAGES.map(({ code }) => code);
    const engine = NodeFS.readFileSync(
      NodePath.resolve(
        import.meta.dirname,
        "../../../modules/meshrouter-dictation/ios/Engine/DictationLanguage.swift",
      ),
      "utf8",
    );
    const named = [...engine.matchAll(/"([a-z]{2})": "[A-Z]/gu)].map((match) => match[1]);
    expect(codes).toHaveLength(29);
    expect(new Set(DICTATION_LANGUAGES.map(({ label }) => label)).size).toBe(29);
    expect(codes.toSorted()).toEqual(named.toSorted());
  });

  it("ticks the checklist and keeps unreadable distinct from missing key", () => {
    expect(
      dictationChecklist({
        state: { key: "none", settings: DEFAULT_DICTATION_SETTINGS },
        microphoneGranted: false,
      }),
    ).toMatchObject({
      keyDone: false,
      keyUnreadable: false,
      microphoneDone: false,
      keyboardDone: false,
      ready: false,
      completedCount: 0,
    });

    expect(
      dictationChecklist({
        state: { key: "unreadable", settings: DEFAULT_DICTATION_SETTINGS },
        microphoneGranted: true,
      }),
    ).toMatchObject({
      keyDone: false,
      keyUnreadable: true,
      microphoneDone: true,
      keyboardDone: false,
      ready: false,
      completedCount: 1,
    });

    expect(
      dictationChecklist({
        state: {
          key: "saved",
          settings: DEFAULT_DICTATION_SETTINGS,
          keyboardSeenAt: 1_700_000_000_000,
        },
        microphoneGranted: true,
      }),
    ).toMatchObject({
      keyDone: true,
      keyUnreadable: false,
      microphoneDone: true,
      keyboardDone: true,
      ready: true,
      completedCount: 3,
    });
  });

  it.each([
    ["works", true, "success", "Works. Your key is saved."],
    ["refused", false, "error", "Groq refused this key. It was not saved."],
    ["notGroq", false, "error", "That is not a Groq key."],
    ["unchecked", true, "warning", "Couldn’t reach Groq. The key is saved, but not checked."],
  ] as const)("answers a key check of %s in plain words", async (check, saved, tone, words) => {
    const saveKey = vi.fn(async () => check);
    const client = createFakeMeshRouterDictation({ saveKey });
    const result = await saveDictationKey(client, "  gsk_fake_test_value  ");
    expect(saveKey).toHaveBeenCalledWith("gsk_fake_test_value");
    expect(result).toMatchObject({ saved, tone });
    expect(String(result.message)).toContain(words);
    expect(JSON.stringify(result)).not.toContain("gsk_fake_test_value");
  });

  it("names xAI only for a draft that looks like one of its keys", async () => {
    const client = createFakeMeshRouterDictation({ saveKey: async () => "notGroq" });
    const xai = await saveDictationKey(client, " xai-fake_test_value ");
    const other = await saveDictationKey(client, "fake_test_value");
    expect(String(xai.message)).toContain("xAI");
    expect(String(other.message)).not.toContain("xAI");
    expect(String(other.message)).toContain("console.groq.com");
    expect(JSON.stringify([xai, other])).not.toContain("fake_test_value");
  });

  it("shows under Try it only what was dictated there", () => {
    const mine = { ok: true, text: "Mine.", heard: "mine", totalMs: 900 } as const;
    const chat = { ok: true, text: "A chat.", heard: "a chat", totalMs: 800 } as const;
    expect(tryItOutcome(null, chat, false)).toBeNull();
    expect(tryItOutcome(null, mine, true)).toBe(mine);
    expect(tryItOutcome(mine, chat, false)).toBe(mine);
    expect(tryItOutcome(mine, { ok: false, problem: "offline" }, true)).toBeNull();
  });

  it("clears history and kept recording when turning history off", async () => {
    const clearHistory = vi.fn(async () => {});
    const client = createFakeMeshRouterDictation({ clearHistory });

    const enabled = await setDictationHistoryEnabled(client, DEFAULT_DICTATION_SETTINGS, true);
    expect(enabled.keepsHistory).toBe(true);
    expect(clearHistory).not.toHaveBeenCalled();

    const disabled = await setDictationHistoryEnabled(client, enabled, false);
    expect(disabled.keepsHistory).toBe(false);
    expect(clearHistory).toHaveBeenCalledTimes(1);
    expect((await client.getState()).settings.keepsHistory).toBe(false);
  });

  it("parses words, clamps own instructions, and drops empty language", async () => {
    expect(parseWordsText("  Kubernetes \n\n cooper netties = Kubernetes \r\n  ")).toEqual([
      "Kubernetes",
      "cooper netties = Kubernetes",
    ]);
    expect(formatWordsText(["Kubernetes", "MeshRouter"])).toBe("Kubernetes\nMeshRouter");
    expect(clampOwnInstructions("a".repeat(LONGEST_OWN_INSTRUCTIONS + 25))).toHaveLength(
      LONGEST_OWN_INSTRUCTIONS,
    );
    expect(CLEAN_TONE_STARTER.length).toBeGreaterThan(0);

    const client = createFakeMeshRouterDictation();
    const withLang = await saveDictationSettings(client, DEFAULT_DICTATION_SETTINGS, {
      language: "de",
      ownInstructions: "x".repeat(LONGEST_OWN_INSTRUCTIONS + 10),
    });
    expect(withLang.language).toBe("de");
    expect(withLang.ownInstructions).toHaveLength(LONGEST_OWN_INSTRUCTIONS);

    const auto = await saveDictationSettings(client, withLang, { language: undefined });
    expect("language" in auto).toBe(false);
  });

  it("flags signing expiry in the last two days and formats durations", () => {
    const now = 1_700_000_000_000;
    const day = 24 * 60 * 60 * 1_000;
    expect(signingExpiry(undefined, now)).toBeNull();
    expect(signingExpiry(now + 5 * day, now)).toMatchObject({ expiresSoon: false, expired: false });
    expect(signingExpiry(now + 2 * day, now)).toMatchObject({ expiresSoon: true, expired: false });
    expect(signingExpiry(now - 1_000, now)).toMatchObject({ expiresSoon: true, expired: true });
    expect(formatDictationDuration(840)).toBe("840 ms");
    expect(formatDictationDuration(1_420)).toBe("1.4 s");
  });

  it("needs no key with speech on the iPhone", () => {
    const state = { key: "none", keyboardSeenAt: 1 } as const;
    const groq = dictationChecklist({
      state: { ...state, settings: DEFAULT_DICTATION_SETTINGS },
      microphoneGranted: true,
    });
    expect(groq).toMatchObject({ ready: false, completedCount: 2, totalCount: 3 });
    const phone = dictationChecklist({
      state: { ...state, settings: { ...DEFAULT_DICTATION_SETTINGS, speech: "phone" } },
      microphoneGranted: true,
    });
    expect(phone).toMatchObject({ ready: true, completedCount: 2, totalCount: 2 });
  });

  it("offers only the languages the iPhone's model knows, and keeps the choice when saving", async () => {
    expect(dictationLanguages(true).map(({ code }) => code)).toEqual(
      expect.arrayContaining(["en", "es", "fr", "de", "pt", "it", "nl", "sv", "pl", "ru"]),
    );
    const engine = NodeFS.readFileSync(
      NodePath.resolve(
        import.meta.dirname,
        "../../../modules/meshrouter-dictation/ios/Engine/PhoneSpeech.swift",
      ),
      "utf8",
    );
    const list = /languages: Set<String> = \[([^\]]+)\]/u.exec(engine)?.[1] ?? "";
    const known = new Set([...list.matchAll(/"([a-z]{2})"/gu)].map((match) => match[1]));
    expect(known.size).toBe(25);
    expect(dictationLanguages(true)).toEqual(
      DICTATION_LANGUAGES.filter(({ code }) => known.has(code)),
    );
    expect(dictationLanguages(false)).toBe(DICTATION_LANGUAGES);

    const saveSettings = vi.fn(async () => {});
    const client = createFakeMeshRouterDictation({ saveSettings });
    const phone = { ...DEFAULT_DICTATION_SETTINGS, speech: "phone" } as const;
    await saveDictationSettings(client, phone, { tone: "clean" });
    expect(saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ speech: "phone", tone: "clean" }),
    );
  });
});
