/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real section rendered to text; what it reads and draws with is stood in */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const { Children, atoms, harness } = vi.hoisted(() => ({
  Children: ({ children }: { children?: import("react").ReactNode }) => <>{children}</>,
  atoms: { catalog: {} },
  harness: { gate: false },
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) =>
    atom === atoms.catalog
      ? { entries: new Map([["env", { target: { gate: harness.gate } }]]) }
      : undefined,
}));
vi.mock("@meshrouter/client-runtime/connection", () => ({
  isGateTarget: (target: { gate: boolean }) => target.gate,
  connectionRoutes: () => [],
  connectionRouteId: () => "",
  pendingRouteOrder: () => null,
  signsInThroughConnect: () => false,
  ConnectionOnboarding: {},
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, Pressable: Children, View: Children }));
vi.mock("react-native-reanimated", () => ({ default: { View: Children } }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/StatusPill", () => ({ StatusPill: () => null }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: atoms.catalog },
}));
vi.mock("../../connection/onboarding", () => ({ pairRouteDirectly: null }));
vi.mock("../../lib/cn", () => ({}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationAtom: () => null },
}));
vi.mock("../../state/session", () => ({
  environmentSession: { preparedConnectionValueAtom: () => null },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../connection/connectionTone", () => ({}));
vi.mock("./access/SessionPermissions", () => ({ SessionPermissions: () => null }));
vi.mock("./components/SettingsDragHandle", () => ({}));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));

import { EnvironmentRoutesSection } from "./EnvironmentRoutesSection";

const render = () =>
  renderToStaticMarkup(
    <EnvironmentRoutesSection
      environmentId={EnvironmentId.make("env")}
      connected={false}
      onAddRoute={() => {}}
    />,
  );

it("offers Add route for a computer the person added, not for one the website listed", () => {
  harness.gate = false;
  expect(render()).toContain("Add route");
  harness.gate = true;
  expect(render()).not.toContain("Add route");
});
