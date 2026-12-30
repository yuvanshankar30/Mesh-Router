import * as NodeFS from "node:fs";

import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import { expect, it, vi } from "vite-plus/test";

import { createFakeMeshRouterDictation } from "../../native/meshrouterDictation.fake";
import {
  DEFAULT_DICTATION_SETTINGS,
  type DictationOutcome,
  type PhoneModel,
} from "../../native/meshrouterDictation.types";
import { createDictationTranscriber, reachedDictationLimit } from "./dictationTranscriber";

const uri = "file:///voice.m4a";

async function start(write: (quiet: boolean) => Promise<DictationOutcome>) {
  const dictation = createFakeMeshRouterDictation(
    { write: vi.fn((_uri, _jobId, quiet) => write(quiet)), cancel: vi.fn() },
    { key: "saved" },
  );
  const withoutKey: VoiceTranscriber = { prepare: vi.fn() };
  const onOutcome = vi.fn();
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const prepared = await createDictationTranscriber({
    dictation,
    withoutKey,
    onOutcome,
    newJobId: () => "job",
  }).prepare(options);
  return {
    dictation,
    withoutKey,
    onOutcome,
    controller,
    transcribe: () => prepared.transcribe(uri, options),
  };
}

it.each([
  ["none", 1],
  ["saved", 0],
] as const)("with key %s asks the gate %i times before the mic opens", async (key, asked) => {
  const check = vi.fn(async () => {});
  const transcriber = createDictationTranscriber({
    dictation: createFakeMeshRouterDictation({}, { key }),
    withoutKey: { check, prepare: vi.fn() },
    onOutcome: () => {},
    newJobId: () => "job",
  });
  await transcriber.check!({ signal: new AbortController().signal });
  expect(check).toHaveBeenCalledTimes(asked);
});

it("stops only a keyed dictation just before the engine's limit", () => {
  expect(reachedDictationLimit(298_999, false, "saved")).toBe(false);
  expect(reachedDictationLimit(299_000, false, "saved")).toBe(true);
  expect(reachedDictationLimit(299_000, true, "saved")).toBe(false);
  expect(reachedDictationLimit(299_000, false, "none")).toBe(false);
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
  expect(run.withoutKey.prepare).not.toHaveBeenCalled();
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

it.each([
  ["saved", 1],
  ["none", 0],
] as const)("with key %s warms the engine %i times before the mic opens", async (key, warmed) => {
  const warm = vi.fn();
  const transcriber = createDictationTranscriber({
    dictation: createFakeMeshRouterDictation({ warm }, { key }),
    withoutKey: { check: vi.fn(async () => {}), prepare: vi.fn() },
    onOutcome: () => {},
    newJobId: () => "job",
  });
  await transcriber.check!({ signal: new AbortController().signal });
  expect(warm).toHaveBeenCalledTimes(warmed);
});

const onPhone = { ...DEFAULT_DICTATION_SETTINGS, speech: "phone" } as const;
const phoneModel: PhoneModel = { state: "ready", bytes: 0, totalBytes: 632, supported: true };

it.each(["none", "unreadable", "saved"] as const)(
  "never lets a phone recording near the gate, with key %s",
  async (key) => {
    const withoutKey = { check: vi.fn(async () => {}), prepare: vi.fn() };
    const write = vi.fn(async (): Promise<DictationOutcome> => ({
      ok: true,
      text: "hello",
      heard: "hello",
      totalMs: 1,
    }));
    const transcriber = createDictationTranscriber({
      dictation: createFakeMeshRouterDictation(
        { write },
        { key, settings: onPhone, phone: phoneModel },
      ),
      withoutKey,
      onOutcome: () => {},
      newJobId: () => "job",
    });
    const options = { signal: new AbortController().signal };
    await transcriber.check!(options);
    const prepared = await transcriber.prepare(options);
    await expect(prepared.transcribe(uri, options)).resolves.toBe("hello");
    expect(write).toHaveBeenCalledTimes(1);
    expect(withoutKey.check).not.toHaveBeenCalled();
    expect(withoutKey.prepare).not.toHaveBeenCalled();
  },
);

it("says the model is missing instead of using Groq or the gate", async () => {
  const withoutKey = { check: vi.fn(async () => {}), prepare: vi.fn() };
  const transcriber = createDictationTranscriber({
    dictation: createFakeMeshRouterDictation(
      {},
      { key: "saved", settings: onPhone, phone: { ...phoneModel, state: "missing" } },
    ),
    withoutKey,
    onOutcome: () => {},
    newJobId: () => "job",
  });
  const options = { signal: new AbortController().signal };
  await expect(transcriber.check!(options)).rejects.toThrow();
  await expect(transcriber.prepare(options)).rejects.toThrow();
  expect(withoutKey.prepare).not.toHaveBeenCalled();
});

it("stops a phone recording at the engine's limit too, without a key", () => {
  expect(reachedDictationLimit(299_000, false, "none", "phone")).toBe(true);
  expect(reachedDictationLimit(298_999, false, "none", "phone")).toBe(false);
  expect(reachedDictationLimit(299_000, false, "none", "groq")).toBe(false);
});
