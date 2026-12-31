/* oxlint-disable meshrouter/no-mock-soup-in-tests -- draws native rows in jsdom: the rows and their titles are real */
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("react-native", () => ({
  View: Children,
  ScrollView: Children,
  Pressable: (props: { accessibilityLabel?: string; children?: ReactNode }) => (
    <button type="button" aria-label={props.accessibilityLabel}>
      {props.children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: { title?: string; children?: ReactNode }) => (
    <section aria-label={props.title}>{props.children}</section>
  ),
}));
vi.mock("../home/useThreadListActions", () => ({
  useThreadListActions: () => ({ confirmDeleteThread: vi.fn() }),
}));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThread: () => vi.fn() }));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: () => ({ title: "New thread" }),
  useProjects: () => [],
  useServerConfigs: () => new Map(),
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/threads", () => ({ threadFamilies: {} }));
vi.mock("../settings/settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({}),
}));

import { useScheduledTaskDestinationLabel } from "../settings/scheduled-task-editor";
import { ThreadSideChatsRow } from "./ThreadSideChatsRow";

function draw(node: ReactNode): string {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(node));
  const html = container.innerHTML;
  act(() => root.unmount());
  return html;
}

it("calls a side chat without a title a new chat", () => {
  const html = draw(
    <ThreadSideChatsRow
      sideChats={[{ id: "chat-1", environmentId: "env-1", title: "New thread" } as never]}
    />,
  );
  expect(html).toContain('aria-label="New chat"');
  expect(html).toContain("Open side chat New chat");
  expect(html).not.toContain("New thread");
});

it("calls an automation's chat without a title a new chat", () => {
  function Label() {
    return useScheduledTaskDestinationLabel("env-1" as never, "chat-1" as never);
  }
  expect(draw(<Label />)).toBe("New chat");
});
