/* oxlint-disable meshrouter/no-mock-soup-in-tests -- draws the native section in jsdom: the section and its hook are real */
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { TextInputDialogRequest } from "../../components/ui/Dialog.types";

const { alert, allowLocalPort, prompt, state } = vi.hoisted(() => ({
  alert: vi.fn(),
  allowLocalPort: vi.fn(),
  prompt: vi.fn(),
  state: { canOperate: true, tunnelOff: false },
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert, prompt }));
vi.mock("./ThreadDetailsRow", () => ({
  DetailSection: (props: { title: string; children?: ReactNode }) => <>{props.children}</>,
  DetailRow: (props: { label: string; onPress?: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../browser/localServerAccess", () => ({ allowLocalPort }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ presentation: null }),
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentPreviewTunnelOff: () => state.tunnelOff,
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.canOperate }));
vi.mock("../../state/preview", () => ({
  previewEnvironment: { discoveredServers: () => null },
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: { servers: [] } }) }));

import { ThreadLocalServers } from "./ThreadLocalServers";

function show(onOpen: (url: string) => void) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <ThreadLocalServers
        environmentId={"env-1" as never}
        threadId={"chat-1" as never}
        onOpen={onOpen}
      />,
    ),
  );
  return { container, close: () => act(() => root.unmount()) };
}

it("opens a port by number when no server is listed", () => {
  const onOpen = vi.fn();
  const screen = show(onOpen);
  try {
    const row = [...screen.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Open a port",
    );
    expect(row).toBeDefined();
    act(() => row!.click());
    const request = prompt.mock.lastCall![0] as TextInputDialogRequest;
    expect(request).toMatchObject({ title: "Open a port", keyboardType: "number-pad" });

    for (const wrong of ["0", "65536", "", "abc"]) {
      alert.mockClear();
      request.onConfirm(wrong);
      expect(alert, wrong).toHaveBeenLastCalledWith("Enter a port from 1 to 65535.");
    }
    expect(allowLocalPort).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();

    request.onConfirm(" 5173 ");
    expect(allowLocalPort).toHaveBeenLastCalledWith("env-1", 5173);
    expect(onOpen).toHaveBeenLastCalledWith("http://localhost:5173");
  } finally {
    screen.close();
  }
});

it("offers no port without terminal rights or with the tunnel off", () => {
  const text = (change: Partial<typeof state>) => {
    Object.assign(state, { canOperate: true, tunnelOff: false }, change);
    const screen = show(() => {});
    const content = screen.container.textContent;
    screen.close();
    return content;
  };

  expect(text({ canOperate: false })).toBe("");
  expect(text({ tunnelOff: true })).toBe("the computer doesn't share its localhost");
});
