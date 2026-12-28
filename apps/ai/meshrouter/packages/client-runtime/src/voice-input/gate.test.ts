import { describe, expect, it, vi } from "vite-plus/test";

import { checkGateVoice, transcribeWithGate } from "./gate.ts";

const audio = new Uint8Array([1, 2, 3]);

function run(send: typeof globalThis.fetch, signal = new AbortController().signal) {
  return transcribeWithGate({
    fetch: send,
    origin: "https://gate.test",
    audio,
    contentType: "audio/mp4",
    signal,
  });
}

const reply = (status: number, body: unknown = { error: "x" }) => Response.json(body, { status });

function check(send: typeof globalThis.fetch, signal = new AbortController().signal) {
  return checkGateVoice({ fetch: send, origin: "https://gate.test", signal });
}

function unansweredFetch() {
  return vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
  );
}

describe("checkGateVoice", () => {
  it("asks the gate whether voice typing has a key", async () => {
    const send = vi.fn<typeof fetch>(async () => reply(200, { available: true }));
    await expect(check(send)).resolves.toBeUndefined();
    expect(send.mock.calls[0]?.[0]).toBe("https://gate.test/gate/voice");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says before recording that voice typing needs a key", async () => {
    const send = vi.fn<typeof fetch>(async () => reply(200, { available: false }));
    await expect(check(send)).rejects.toMatchObject({
      code: "not-set-up",
      message: "Voice typing needs a Groq key. Whoever runs the gate can add one.",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("refuses a signed-out check and leaves other failures to transcription", async () => {
    await expect(check(async () => reply(401, { error: "signed_out" }))).rejects.toMatchObject({
      code: "unavailable",
      message: "Sign in again to use voice typing.",
    });
    await expect(check(async () => reply(503))).resolves.toBeUndefined();
    await expect(
      check(async () => {
        throw new TypeError("offline");
      }),
    ).resolves.toBeUndefined();
  });

  it("carries on after two seconds when the gate does not answer", async () => {
    vi.useFakeTimers();
    try {
      const send = unansweredFetch();
      const pending = check(send);
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(pending).resolves.toBeUndefined();
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting as soon as the caller cancels", async () => {
    vi.useFakeTimers();
    try {
      const send = unansweredFetch();
      const aborted = new AbortController();
      const pending = check(send, aborted.signal);
      const outcome = expect(pending).rejects.toMatchObject({ code: "cancelled" });
      aborted.abort();
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends nothing when already aborted", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const unused = vi.fn<typeof fetch>();
    await expect(check(unused, aborted.signal)).rejects.toMatchObject({ code: "cancelled" });
    expect(unused).not.toHaveBeenCalled();
  });
});

describe("transcribeWithGate", () => {
  it("posts the bytes as they are and returns the text, empty included", async () => {
    const send = vi.fn<typeof fetch>(async () => reply(200, { text: "" }));
    await expect(run(send)).resolves.toBe("");
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe("https://gate.test/gate/transcribe");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "content-type": "audio/mp4" });
    expect(init?.body).toBe(audio);
  });

  it.each([
    [401, "unavailable", "Sign in again"],
    [413, "transcription-failed", "too long"],
    [415, "transcription-failed", "format"],
    [429, "transcription-failed", "Too many"],
    [503, "unavailable", "isn’t available"],
    [500, "transcription-failed", "Voice transcription failed."],
  ])("maps %i without retrying", async (status, code, message) => {
    const send = vi.fn<typeof fetch>(async () => reply(status));
    await expect(run(send)).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says the gate has no voice typing set up", async () => {
    const send = vi.fn<typeof fetch>(async () => reply(503, { error: "voice_unavailable" }));
    await expect(run(send)).rejects.toMatchObject({
      code: "not-set-up",
      message: "Voice typing needs a Groq key. Whoever runs the gate can add one.",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("rejects a success without text", async () => {
    await expect(run(async () => reply(200, {}))).rejects.toMatchObject({
      code: "transcription-failed",
    });
  });

  it("retries a 502 once", async () => {
    const send = vi.fn<typeof fetch>(async () => reply(502));
    await expect(run(send)).rejects.toMatchObject({
      code: "transcription-failed",
      message: "Voice typing failed. Try again.",
    });
    expect(send).toHaveBeenCalledTimes(2);
    send.mockClear();
    send.mockResolvedValueOnce(reply(502)).mockResolvedValueOnce(reply(200, { text: "hi" }));
    await expect(run(send)).resolves.toBe("hi");
  });

  it("retries a network failure once", async () => {
    const send = vi.fn<typeof fetch>(async () => {
      throw new TypeError("offline");
    });
    await expect(run(send)).rejects.toMatchObject({
      code: "transcription-failed",
      message: expect.stringContaining("Couldn’t reach voice typing"),
    });
    expect(send).toHaveBeenCalledTimes(2);
    send.mockClear();
    send
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(reply(200, { text: "back" }));
    await expect(run(send)).resolves.toBe("back");
  });

  it("sends nothing when already aborted, and never retries an abort", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const unused = vi.fn<typeof fetch>();
    await expect(run(unused, aborted.signal)).rejects.toMatchObject({ code: "cancelled" });
    expect(unused).not.toHaveBeenCalled();

    const during = new AbortController();
    const send = vi.fn<typeof fetch>(async (_url, init) => {
      expect(init?.signal).toBe(during.signal);
      during.abort();
      throw new DOMException("aborted", "AbortError");
    });
    await expect(run(send, during.signal)).rejects.toMatchObject({ code: "cancelled" });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
