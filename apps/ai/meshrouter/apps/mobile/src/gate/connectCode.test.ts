import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CONNECT_PROBLEMS,
  type ConnectingPhone,
  connectWithCode,
  leaveConnecting,
  readConnectCode,
} from "./connectCode";

const gate = {
  request: vi.fn<ConnectingPhone["send"]>(),
  check: vi.fn<ConnectingPhone["signedIn"]>(),
};
const phone: ConnectingPhone = {
  send: gate.request,
  newSecret: async () => ({ verifier: "verifier", challenge: "challenge" }),
  name: "iPhone 17 Pro",
  signedIn: gate.check,
};

const CODE = "a".repeat(43);
const status = (value: number) => new Response(null, { status: value });
const claimed = () => Response.json({ number: "4827" });

const connect = (
  text = `MR-${CODE}`,
  controller = new AbortController(),
  onNumber: (number: string) => void = () => {},
) => connectWithCode(text, { signal: controller.signal, onNumber }, phone);

describe("connecting with a code", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    gate.request.mockReset();
    gate.check.mockReset().mockResolvedValue(true);
  });
  afterEach(() => vi.useRealTimers());

  it("reads only a MeshRouter code", () => {
    expect(readConnectCode(` MR-${CODE}\n`)).toBe(CODE);
    expect(readConnectCode(`MR-${CODE.slice(0, 20)} ${CODE.slice(20)}`)).toBe(CODE);
    expect(readConnectCode(CODE)).toBeNull();
    expect(readConnectCode("MR-short")).toBeNull();
    expect(readConnectCode("hello")).toBeNull();
    expect(readConnectCode(`https://meshrouter.example.com/?code=MR-${CODE}`)).toBeNull();
  });

  it("sends nothing for another text", async () => {
    expect(await connect("https://example.com")).toBe("notCode");
    expect(gate.request).not.toHaveBeenCalled();
  });

  it("shows the number, waits for the website, then is signed in", async () => {
    gate.request
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(status(202))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(status(204));
    const onNumber = vi.fn();
    const result = connect(undefined, undefined, onNumber);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await result).toBeNull();
    expect(onNumber).toHaveBeenCalledWith("4827");
    expect(gate.request.mock.calls[0]).toEqual([
      "app/connect",
      { code: CODE, challenge: "challenge", name: "iPhone 17 Pro" },
    ]);
    expect(gate.request.mock.calls[3]).toEqual([
      "app/connect/finish",
      { code: CODE, verifier: "verifier" },
    ]);
    expect(gate.check).toHaveBeenCalledOnce();
  });

  it.each([
    [403, "That code was used or is too old. Get a new one."],
    [429, "Too many tries. Wait a minute."],
    [401, "Update your website first, then try again."],
    [404, "Update your website first, then try again."],
    [500, "No connection. Try again."],
  ])("says what a %i answer to the code means", async (code, text) => {
    gate.request.mockResolvedValueOnce(status(code));
    const problem = await connect();
    expect(CONNECT_PROBLEMS[problem!]).toBe(text);
  });

  it("says when there is no connection", async () => {
    gate.request.mockRejectedValueOnce(new TypeError("offline"));
    expect(await connect()).toBe("offline");
  });

  it("stops asking when the website refuses", async () => {
    gate.request.mockResolvedValueOnce(claimed()).mockResolvedValueOnce(status(403));
    const result = connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toBe("badCode");
    expect(gate.request).toHaveBeenCalledTimes(2);
  });

  it("gives up after 5 minutes", async () => {
    gate.request.mockImplementation(async (path) =>
      path === "app/connect" ? claimed() : status(202),
    );
    const result = connect();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(await result).toBe("badCode");
  });

  it("stops asking on Cancel", async () => {
    gate.request.mockImplementation(async (path) =>
      path === "app/connect" ? claimed() : status(202),
    );
    const controller = new AbortController();
    const result = connect(undefined, controller);
    await vi.advanceTimersByTimeAsync(4_000);
    controller.abort();
    expect(await result).toBeNull();
    const asked = gate.request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(gate.request).toHaveBeenCalledTimes(asked);
  });

  it("ends the session when Cancel was tapped as the gate let the phone in", async () => {
    const controller = new AbortController();
    gate.request.mockImplementation(async (path) => {
      if (path === "app/connect") return claimed();
      controller.abort();
      return status(204);
    });
    const result = connect(undefined, controller);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await result).toBeNull();
    expect(gate.request).toHaveBeenLastCalledWith("signout", {});
    expect(gate.check).not.toHaveBeenCalled();
  });

  it("asks again until the gate says the phone is signed in", async () => {
    gate.request.mockResolvedValueOnce(claimed()).mockResolvedValueOnce(status(204));
    gate.check.mockResolvedValueOnce(false);
    const result = connect();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await result).toBeNull();
    expect(gate.check).toHaveBeenCalledTimes(2);
  });

  it("ends the session when Cancel is tapped while asking who is signed in", async () => {
    const controller = new AbortController();
    gate.request.mockResolvedValueOnce(claimed()).mockResolvedValue(status(204));
    gate.check.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    const result = connect(undefined, controller);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await result).toBeNull();
    expect(gate.request).toHaveBeenLastCalledWith("signout", {});
  });

  it.each([
    { signedIn: true, last: "app/connect/finish" },
    { signedIn: false, last: "signout" },
  ])(
    "keeps the sign-in when Welcome goes away because of it (signed in: $signedIn)",
    async (leaving) => {
      const controller = new AbortController();
      gate.request.mockResolvedValueOnce(claimed()).mockResolvedValue(status(204));
      gate.check.mockImplementationOnce(async () => {
        leaveConnecting(controller, leaving.signedIn);
        return true;
      });
      const result = connect(undefined, controller);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await result).toBeNull();
      expect(gate.request.mock.lastCall?.[0]).toBe(leaving.last);
    },
  );
});
