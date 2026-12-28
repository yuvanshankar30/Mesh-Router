import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import { expect, it, vi } from "vite-plus/test";

import { createFakeMeshRouterDictation } from "../../native/meshrouterDictation.fake";
import type { DictationOutcome } from "../../native/meshrouterDictation.types";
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

it("names a missing connection in the Watch's words", async () => {
  const run = await start(async () => ({ ok: false, problem: "offline" }));
  // `DictationProblem.watchMessage` in apps/watch/Sources/Dictation.swift.
  await expect(run.transcribe()).rejects.toMatchObject({ message: "No internet. Try again." });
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
