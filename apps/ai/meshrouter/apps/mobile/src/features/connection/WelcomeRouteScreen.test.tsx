/* oxlint-disable t3code/no-mock-soup-in-tests -- the real screen rendered to text; what it reads and draws with is stood in */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const { Children, atoms, harness } = vi.hoisted(() => ({
  Children: ({ children }: { children?: import("react").ReactNode }) => <>{children}</>,
  atoms: { session: {}, catalog: {}, hasDirect: {}, account: {} },
  harness: { website: true, direct: false },
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown, select?: (value: unknown) => unknown) => {
    if (atom === atoms.session) return select?.({ state: "signed-out" });
    return atom === atoms.catalog || (atom === atoms.hasDirect && harness.direct);
  },
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: {},
  StatusBar: () => null,
  StyleSheet: { absoluteFill: {} },
  View: Children,
}));
vi.mock("react-native-reanimated", () => ({ default: { View: Children }, FadeIn: {} }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: {},
  useIsFocused: () => true,
  useNavigation: () => ({}),
}));
vi.mock("expo-camera", () => ({ Camera: {}, CameraView: () => null }));
vi.mock("expo-clipboard", () => ({}));
vi.mock("expo-device", () => ({}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/WelcomeIntro", () => ({ WelcomeIntro: Children }));
vi.mock("../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "light" }),
}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollEdgeEffectsContext: Children,
}));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: atoms.catalog },
}));
vi.mock("../../lib/launch-splash", () => ({}));
vi.mock("../../lib/root-stack-reset", () => ({}));
vi.mock("../../lib/rootNavigation", () => ({}));
vi.mock("../../gate/session", () => ({
  gateSessionAtom: atoms.session,
  HAS_GATE_ADDRESS: false,
  hasWebsiteComputers: () => harness.website,
}));
vi.mock("../../gate/directComputers", () => ({ hasDirectComputerAtom: atoms.hasDirect }));
vi.mock("../layout/account-presentation", () => ({ accountSheetPresentedAtom: atoms.account }));

import { WelcomeRouteScreen } from "./WelcomeRouteScreen";

it("offers a way past the website's computers before any computer was added", () => {
  harness.website = true;
  expect(renderToStaticMarkup(<WelcomeRouteScreen />)).toContain("Use only my own computers");
  harness.website = false;
  expect(renderToStaticMarkup(<WelcomeRouteScreen />)).not.toContain("Use only my own computers");
});

it("says that a computer was added while the website's chats stay covered", () => {
  harness.website = true;
  expect(renderToStaticMarkup(<WelcomeRouteScreen />)).not.toContain("Your computer is added.");
  harness.direct = true;
  expect(renderToStaticMarkup(<WelcomeRouteScreen />)).toContain("Your computer is added.");
  harness.direct = false;
});

it("says what to do on a computer that has no screen", () => {
  harness.website = false;
  const page = renderToStaticMarkup(<WelcomeRouteScreen />);
  expect(page).toContain("choose Connect a phone.");
  expect(page).toContain("No screen there? Run its link command.");
});
