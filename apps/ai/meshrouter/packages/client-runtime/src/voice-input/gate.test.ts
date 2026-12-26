import { describe, expect, it, vi } from "vite-plus/test";

import { transcribeWithGate } from "./gate.ts";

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
