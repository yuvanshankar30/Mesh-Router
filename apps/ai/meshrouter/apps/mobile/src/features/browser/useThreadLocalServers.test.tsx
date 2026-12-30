// @vitest-environment jsdom
/* oxlint-disable t3code/no-mock-soup-in-tests -- the real hook and port rule; the computer and its session are stood in */
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../state/entities", () => ({ useEnvironmentPreviewTunnelOff: () => false }));
// A busy computer: asked again, its list does not arrive in time.
vi.mock("../../state/preview", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const AsyncResult = await import("effect/reactivity/AsyncResult");
  const late = Atom.make(AsyncResult.initial());
  return { previewEnvironment: { discoveredServers: () => late } };
});
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: { servers: [{ port: 5173, agent: { threadId: "chat-1" } }] },
  }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
  environmentSession: {},
}));

import { isLocalPortAllowed } from "./localServerAccess";
import { useThreadLocalServers } from "./useThreadLocalServers";

const computer = EnvironmentId.make("computer-1");

function Listed() {
  const { servers } = useThreadLocalServers(computer, ThreadId.make("chat-1"));
  return <p>{servers.map((server) => server.port)}</p>;
}

it("opens a port it listed, however late the computer's next list is", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<Listed />));
  expect(container.textContent).toBe("5173");

  vi.useFakeTimers();
  const listed = isLocalPortAllowed(computer, 5173);
  const typed = isLocalPortAllowed(computer, 8765);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await listed).toBe(true);
  expect(await typed).toBe(false);
  vi.useRealTimers();
  act(() => root.unmount());
});
