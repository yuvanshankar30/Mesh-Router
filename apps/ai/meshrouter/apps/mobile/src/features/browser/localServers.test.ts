import { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { DiscoveredLocalServer } from "@meshrouter/contracts/preview";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  answerAccessRequest,
  createLocalPortAccess,
  parsePort,
  readConnected,
  threadLocalServers,
  typedAddress,
} from "./localServers";

const computer = EnvironmentId.make("computer-1");
const other = EnvironmentId.make("computer-2");

function accessTo(...ports: number[]) {
  const list = Atom.make(AsyncResult.success({ servers: ports.map((port) => ({ port })) }));
  return createLocalPortAccess({ registry: AtomRegistry.make(), serversAtom: () => list });
}

afterEach(() => vi.useRealTimers());

it("opens a listed port and refuses an unlisted one", async () => {
  const access = accessTo(5173);
  expect(await access.isAllowed(computer, 5173)).toBe(true);
  expect(await access.isAllowed(computer, 8765)).toBe(false);
});

it("opens an allowed port on that computer only", async () => {
  const access = accessTo();
  access.allow(computer, 8765);
  expect(await access.isAllowed(computer, 8765)).toBe(true);
  expect(await access.isAllowed(other, 8765)).toBe(false);
});

it("refuses when the server list never arrives", async () => {
  vi.useFakeTimers();
  const list = Atom.make(AsyncResult.initial<{ servers: { port: number }[] }>());
  const access = createLocalPortAccess({
    registry: AtomRegistry.make(),
    serversAtom: () => list,
  });
  let answer: boolean | undefined;
  void access.isAllowed(computer, 5173).then((allowed) => {
    answer = allowed;
  });
  await vi.advanceTimersByTimeAsync(3_900);
  expect(answer).toBeUndefined();
  await vi.advanceTimersByTimeAsync(200);
  expect(answer).toBe(false);
});

it("answers a refused port without reading a tunnel ticket", async () => {
  const calls: string[] = [];
  const answer = (port: number | undefined, listed: boolean, connected = true) =>
    answerAccessRequest({
      port,
      isAllowed: async () => listed,
      isConnected: async () => connected,
      readTunnelUrl: async () => {
        calls.push("ticket");
        return "wss://example.com/api/preview/tunnel";
      },
      onBlocked: (blocked) => calls.push(`blocked ${blocked}`),
      onAccess: (available) => calls.push(`access ${available}`),
    });

  expect(await answer(8765, false)).toBe("");
  expect(calls.splice(0)).toEqual(["blocked 8765"]);
  expect(await answer(5173, true)).toBe("wss://example.com/api/preview/tunnel");
  expect(calls.splice(0)).toEqual(["ticket", "access true"]);
  // Offline there is no list to be on, so the page says "Not connected", not "not listed".
  expect(await answer(5173, false, false)).toBeNull();
  expect(calls.splice(0)).toEqual(["access false"]);
  // A view that names no port keeps working as before.
  expect(await answer(undefined, false)).toBe("wss://example.com/api/preview/tunnel");
});

it("reads a connection that is there, one that arrives, and none", async () => {
  vi.useFakeTimers();
  const registry = AtomRegistry.make();
  const session = Atom.make(AsyncResult.success(Option.none<string>()));
  registry.mount(session);
  const answers: boolean[] = [];
  const read = () =>
    void readConnected(registry, session).then((connected) => answers.push(connected));

  read();
  await vi.advanceTimersByTimeAsync(1_100);
  expect(answers.splice(0)).toEqual([false]);
  read();
  await vi.advanceTimersByTimeAsync(100);
  registry.set(session, AsyncResult.success(Option.some("session")));
  await vi.advanceTimersByTimeAsync(0);
  expect(answers.splice(0)).toEqual([true]);
  read();
  await vi.advanceTimersByTimeAsync(0);
  expect(answers).toEqual([true]);
});

it("lists the chat's own servers once each, in port order", () => {
  const chat = ThreadId.make("chat-1");
  const server = (port: number, owner: Partial<DiscoveredLocalServer>): DiscoveredLocalServer => ({
    host: "localhost",
    port,
    url: `http://localhost:${port}`,
    processName: null,
    pid: null,
    terminal: null,
    ...owner,
  });
  const servers = [
    server(8000, { agent: { threadId: chat } }),
    server(5173, { terminal: { threadId: chat, terminalId: "term-1" } }),
    server(5173, { agent: { threadId: chat } }),
    server(3000, { agent: { threadId: ThreadId.make("chat-2") } }),
    server(9000, {}),
  ];
  expect(threadLocalServers(servers, chat).map((entry) => entry.port)).toEqual([5173, 8000]);
});

it("reads a bare port, with or without a path, as the computer's localhost", () => {
  expect(typedAddress("5173")).toBe("http://localhost:5173");
  expect(typedAddress(" 5173/admin?tab=1 ")).toBe("http://localhost:5173/admin?tab=1");
  expect(typedAddress("65535")).toBe("http://localhost:65535");
  expect(typedAddress("0")).toBeNull();
  expect(typedAddress("65536/admin")).toBeNull();
  // Anything else is left for the address rules.
  expect(typedAddress("localhost:5173")).toBe("localhost:5173");
  expect(typedAddress("10.0.0.1")).toBe("10.0.0.1");
});

it("takes a port from 1 to 65535 and nothing else", () => {
  expect(parsePort(" 8080 ")).toBe(8080);
  expect(parsePort("1")).toBe(1);
  for (const text of ["", "0", "65536", "-1", "80.5", "1e3", "port"]) {
    expect(parsePort(text), text).toBeNull();
  }
});
