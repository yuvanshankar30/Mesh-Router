/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real header item rendered to text; what it reads and draws with is stood in */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const { Children, session } = vi.hoisted(() => ({
  Children: ({ children }: { children?: import("react").ReactNode }) => <>{children}</>,
  session: { value: { state: "unknown" } as { state: string; email?: string } },
}));

vi.mock("@effect/atom-react", () => ({
  // Read without a selector: the choice to show what is used, which is off here.
  useAtomValue: (_atom: unknown, select?: (value: unknown) => unknown) =>
    select ? select(session.value) : false,
}));
vi.mock("react-native", () => ({
  Pressable: ({
    testID,
    accessibilityLabel,
    children,
  }: {
    testID: string;
    accessibilityLabel: string;
    children?: import("react").ReactNode;
  }) => (
    <button id={testID} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-svg", () => ({ default: Children, Circle: () => null }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i>{name}</i>,
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Toolbar", () => ({
  Toolbar: Object.assign(Children, { Custom: Children }),
}));
vi.mock("../../gate/session", () => ({ gateSessionAtom: {} }));
vi.mock("../../native/v5-workspace-context", async () => {
  const { createContext } = await import("react");
  return { NativeWorkspaceTabActivityContext: createContext(null) };
});
vi.mock("../../state/preferences", () => ({ usageLimitsShowUsedAtom: {} }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  WORKSPACE_TAB_LABELS: { usage: "Usage" },
}));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => () => {},
}));
vi.mock("../usage/UsageLimitsSection", () => ({ useRefreshLimits: () => ({ now: 0 }) }));
vi.mock("./home-route-visibility", () => ({ useAtomValueWhileVisible: () => new Map() }));

import { AccountUsageToolbar } from "./AccountUsageButton";

// An item that joins the bar later makes UIKit rebuild it, which closes a menu that is open there.
it("keeps its place in the bar before the account or its usage is known", () => {
  for (const [value, shows] of [
    [
      { state: "unknown" },
      '<button id="workspace-account" aria-label="Usage"><i>person</i></button>',
    ],
    [{ state: "signed-in", email: "" }, "<i>person</i>"],
    [{ state: "signed-in", email: "alex@example.com" }, 'aria-label="Usage for Alex">A<'],
  ] as const) {
    session.value = value;
    expect(renderToStaticMarkup(<AccountUsageToolbar />)).toContain(shows);
  }
});
