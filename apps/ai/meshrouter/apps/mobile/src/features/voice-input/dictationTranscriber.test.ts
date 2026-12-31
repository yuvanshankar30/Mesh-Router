import * as NodeFS from "node:fs";

import { VoiceTranscriptionError } from "@meshrouter/client-runtime/voice-input";
import { mSource } from "gt-react-native";
import { expect, it, vi } from "vite-plus/test";

import { createFakeMeshRouterDictation } from "../../native/meshrouterDictation.fake";
import {
  DEFAULT_DICTATION_SETTINGS,
  type DictationOutcome,
  type DictationState,
  type PhoneModel,
} from "../../native/meshrouterDictation.types";
import { micWriterMessage } from "./dictationMessages";
import type { MicWriter } from "./dictationState";
import { createDictationTranscriber, reachedDictationLimit } from "./dictationTranscriber";

const uri = "file:///voice.m4a";

async function start(write: (quiet: boolean) => Promise<DictationOutcome>) {
  const dictation = createFakeMeshRouterDictation(
    { write: vi.fn((_uri, _jobId, quiet) => write(quiet)), cancel: vi.fn() },
    { key: "saved" },
  );
  const onOutcome = vi.fn();
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const prepared = await createDictationTranscriber({
    dictation,
    website: { prepare: vi.fn() },
    askWebsite: async () => true,
    getApple: async () => null,
    onWriter: () => {},
    onOutcome,
    newJobId: () => "job",
  }).prepare(options);
  return {
    dictation,
    onOutcome,
    controller,
    transcribe: () => prepared.transcribe(uri, options),
  };
}

it("stops only the engine's dictation, just before its limit", () => {
  expect(reachedDictationLimit(298_999, false, "engine")).toBe(false);
  expect(reachedDictationLimit(299_000, false, "engine")).toBe(true);
  expect(reachedDictationLimit(299_000, true, "engine")).toBe(false);
  expect(reachedDictationLimit(299_000, false, "website")).toBe(false);
  expect(reachedDictationLimit(299_000, false, "apple")).toBe(false);
  expect(reachedDictationLimit(299_000, false, null)).toBe(false);
});

it("returns the plain words when clean-up didn't happen, and keeps the outcome", async () => {
  const outcome: DictationOutcome = {
    ok: true,
    text: "um hello",
    heard: "um hello",
    plainBecause: "cleanupSlow",
    totalMs: 900,
  };
  const run = await start(async () => outcome);
  await expect(run.transcribe()).resolves.toBe("um hello");
  expect(run.onOutcome).toHaveBeenCalledWith(outcome);
});

it("says how long to wait at Groq's limit", async () => {
  const run = await start(async () => ({ ok: false, problem: "limit", waitSeconds: 61 }));
  await expect(run.transcribe()).rejects.toMatchObject({
    code: "transcription-failed",
    message: expect.stringContaining("2"),
  });
});

it.each([
  ["offline", "No internet. Try again."],
  ["lost", "The connection broke. Try another network."],
  ["blocked", "Groq blocked this. Turn off your VPN or check your key’s permissions."],
] as const)("says %s in the Watch's words", async (problem, message) => {
  const watch = NodeFS.readFileSync(
    new URL("../../../../watch/Sources/Dictation.swift", import.meta.url),
    "utf8",
  );
  expect(watch).toContain(`"${message}"`);
  const run = await start(async () => ({ ok: false, problem }));
  await expect(run.transcribe()).rejects.toMatchObject({ message });
});

it("cancels the engine's job and keeps no outcome", async () => {
  let finish!: (outcome: DictationOutcome) => void;
  const run = await start(() => new Promise((resolve) => (finish = resolve)));
  const text = run.transcribe();
  run.controller.abort();
  expect(run.dictation.cancel).toHaveBeenCalledWith("job");
  finish({ ok: false, problem: "cancelled" });
  await expect(text).rejects.toMatchObject({ code: "cancelled" });
  expect(run.onOutcome).not.toHaveBeenCalled();
});

it("sends a recording it heard nothing in when the person retries", async () => {
  const run = await start(async (quiet) =>
    quiet
      ? { ok: true, text: "hi", heard: "hi", totalMs: 1 }
      : { ok: false, problem: "heardNothing" },
  );
  await expect(run.transcribe()).rejects.toMatchObject({ code: "transcription-failed" });
  await expect(run.transcribe()).resolves.toBe("hi");
});

it("says there is nothing to write, and gives the plain words without asking again", async () => {
  const heard = "Tell Sam I'm late. Never mind.";
  const run = await start(async () => ({ ok: true, text: "", heard, totalMs: 1 }));
  await expect(run.transcribe()).rejects.toMatchObject({
    code: "nothing-to-write",
    message: "Nothing to write.",
  });
  await expect(run.transcribe()).resolves.toBe(heard);
  expect(run.dictation.write).toHaveBeenCalledTimes(1);
});

it("shows no error text for a slip of the finger", async () => {
  const run = await start(async () => ({ ok: false, problem: "tooShort" }));
  await expect(run.transcribe()).resolves.toBe("");
});

it("ends a recording still heard as nothing after it was sent anyway", async () => {
  const run = await start(async () => ({ ok: false, problem: "heardNothing" }));
  await expect(run.transcribe()).rejects.toMatchObject({
    message: expect.stringContaining("send it anyway"),
  });
  // No words ends it: the next tap records again instead of resending the same silence.
  await expect(run.transcribe()).resolves.toBe("");
});

const phoneModel: PhoneModel = { state: "ready", bytes: 0, totalBytes: 632, supported: true };
const refused = new VoiceTranscriptionError({ code: "not-set-up", message: "Add a Groq key." });

/** One recording as the controller makes it, with a writer behind each of the three doors. */
function mic(input: {
  readonly key: DictationState["key"];
  readonly speech?: "phone";
  readonly model?: PhoneModel["state"];
  /** Why the website can't write: signed out, or no key there. "silent" when it doesn't answer. */
  readonly website?: Error | "silent";
  readonly apple?: "missing";
}) {
  const writes = (text: string) => ({
    prepare: vi.fn(async () => ({ locale: "auto", transcribe: async () => text })),
  });
  const website = writes("website");
  const askWebsite = vi.fn(async () => {
    if (input.website instanceof Error) throw input.website;
    return input.website !== "silent";
  });
  const apple = writes("apple");
  const getApple = vi.fn(async () => (input.apple === "missing" ? null : apple));
  const warm = vi.fn();
  const write = vi.fn(async (): Promise<DictationOutcome> => ({
    ok: true,
    text: "engine",
    heard: "engine",
    totalMs: 1,
  }));
  const writers: MicWriter[] = [];
  const dictation = createFakeMeshRouterDictation(
    { warm, write },
    {
      key: input.key,
      settings: { ...DEFAULT_DICTATION_SETTINGS, speech: input.speech ?? "groq" },
      phone: { ...phoneModel, state: input.model ?? "ready" },
    },
  );
  const transcriber = createDictationTranscriber({
    dictation,
    website,
    askWebsite,
    getApple,
    onWriter: (writer) => writers.push(writer),
    onOutcome: () => {},
    newJobId: () => "job",
  });
  const record = async (signal = new AbortController().signal) => {
    await transcriber.check!({ signal });
    const prepared = await transcriber.prepare({ signal });
    return prepared.transcribe(uri, { signal });
  };
  return {
    transcriber,
    dictation,
    record,
    website,
    askWebsite,
    getApple,
    warm,
    write,
    writers,
  };
}

it.each([
  { chosen: "the iPhone's model", key: "none", speech: "phone", writer: "engine" },
  { chosen: "the iPhone's model over a key", key: "saved", speech: "phone", writer: "engine" },
  {
    chosen: "the iPhone's model, key locked",
    key: "unreadable",
    speech: "phone",
    writer: "engine",
  },
  { chosen: "a Groq key", key: "saved", writer: "engine" },
  { chosen: "nothing, the website can write", key: "none", writer: "website" },
  { chosen: "nothing, the website can't write", key: "none", website: refused, writer: "apple" },
  { chosen: "nothing, no answer", key: "none", website: "silent", writer: "apple" },
] as const)("with $chosen, only the $writer writes", async ({ writer, ...given }) => {
  const run = mic(given);
  await expect(run.record()).resolves.toBe(writer);
  expect(run.writers).toEqual([writer]);
  expect(run.warm).toHaveBeenCalledTimes(writer === "engine" ? 1 : 0);
  expect(run.write).toHaveBeenCalledTimes(writer === "engine" ? 1 : 0);
  expect(run.askWebsite).toHaveBeenCalledTimes(writer === "engine" ? 0 : 1);
  expect(run.website.prepare).toHaveBeenCalledTimes(writer === "website" ? 1 : 0);
  expect(run.getApple).toHaveBeenCalledTimes(writer === "apple" ? 1 : 0);
});

it.each([
  { why: "the model is missing", key: "saved", speech: "phone", model: "missing" },
  { why: "the key can't be read", key: "unreadable" },
] as const)("uses nothing else when $why", async ({ why: _why, ...given }) => {
  const run = mic(given);
  await expect(run.record()).rejects.toMatchObject({ code: "transcription-failed" });
  expect(run.writers).toEqual([]);
  expect(run.askWebsite).not.toHaveBeenCalled();
  expect(run.getApple).not.toHaveBeenCalled();
});

it("says why the website can't write where Apple's dictation is missing", async () => {
  const run = mic({ key: "none", website: refused, apple: "missing" });
  await expect(run.record()).rejects.toBe(refused);
  expect(run.writers).toEqual([]);
});

it("still tries a website that doesn't answer where Apple's dictation is missing", async () => {
  const run = mic({ key: "none", website: "silent", apple: "missing" });
  await expect(run.record()).resolves.toBe("website");
});

it.each([
  { why: "doesn't answer", website: "silent", result: "website", writers: ["website"] },
  { why: "refuses", website: refused, result: "no language", writers: [] },
] as const)(
  "knows before the microphone opens that Apple's language is missing, where the website $why",
  async ({ website, result, writers }) => {
    const run = mic({ key: "none", website });
    run.getApple.mockResolvedValue({
      prepare: vi.fn(async () => ({
        locale: "en",
        start: () => Promise.reject(new Error("no language")),
        transcribe: async () => "apple",
      })),
    });
    const text = run.record().catch((error: Error) => error.message);
    await expect(text).resolves.toBe(result);
    expect(run.writers).toEqual(writers);
  },
);

it("doesn't turn to Apple when the website fails after recording", async () => {
  const run = mic({ key: "none" });
  run.website.prepare.mockResolvedValue({
    locale: "auto",
    transcribe: () => Promise.reject(refused),
  });
  await expect(run.record()).rejects.toBe(refused);
  expect(run.getApple).not.toHaveBeenCalled();
});

it.each([
  { model: "ready", retried: { text: "engine" } },
  { model: "missing", retried: { code: "transcription-failed" } },
] as const)(
  "keeps a retried recording from the website once speech on the iPhone is chosen: model $model",
  async ({ model, retried }) => {
    const run = mic({ key: "none", model });
    const send = vi.fn(() => Promise.reject(refused));
    run.website.prepare.mockResolvedValue({ locale: "auto", transcribe: send });
    const options = { signal: new AbortController().signal };
    await run.transcriber.check!(options);
    const prepared = await run.transcriber.prepare(options);
    await expect(prepared.transcribe(uri, options)).rejects.toBe(refused);
    await run.dictation.saveSettings({ ...DEFAULT_DICTATION_SETTINGS, speech: "phone" });
    const retry = prepared.transcribe(uri, options).then(
      (text) => ({ text }),
      (error: unknown) => error,
    );
    await expect(retry).resolves.toMatchObject(retried);
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it("asks anew at each recording, and a cancelled one chooses nobody", async () => {
  const run = mic({ key: "none", website: refused });
  const cancelled = new AbortController();
  run.askWebsite.mockImplementationOnce(async () => {
    cancelled.abort();
    throw refused;
  });
  await expect(run.record(cancelled.signal)).rejects.toMatchObject({ code: "cancelled" });
  expect(run.getApple).not.toHaveBeenCalled();
  await expect(run.record()).resolves.toBe("apple");
  run.askWebsite.mockResolvedValueOnce(true);
  await expect(run.record()).resolves.toBe("website");
  expect(run.writers).toEqual(["apple", "website"]);
});

it.each([
  { key: "saved", speech: "phone", says: "speech model on this iPhone" },
  { key: "none", speech: "phone", says: "speech model on this iPhone" },
  { key: "none", speech: "groq", says: "Apple’s built-in dictation" },
  { key: "saved", speech: "groq", says: "Voice typing uses Groq." },
  { key: "unreadable", speech: "groq", says: "Voice typing uses Groq." },
] as const)("Settings names the writer: key $key, speech $speech", ({ key, speech, says }) => {
  const settings = { ...DEFAULT_DICTATION_SETTINGS, speech };
  expect(mSource(micWriterMessage({ key, settings }))).toContain(says);
});
