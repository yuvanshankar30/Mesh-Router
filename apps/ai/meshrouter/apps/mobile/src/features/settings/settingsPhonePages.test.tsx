/* oxlint-disable t3code/no-mock-soup-in-tests -- real pages rendered to text; what they read and draw with is stood in */
import { mSource } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const { Children, Nothing, state } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => children,
  Nothing: () => null,
  state: {
    themeMode: "system",
    themeIds: { light: "", dark: "" },
    goBack: vi.fn(),
    close: null as (() => void) | null,
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (values: { ios?: unknown }) => values.ios },
  View: Children,
  Pressable: ({
    children,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean };
  }) => (
    <button aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-svg", () => ({
  default: Nothing,
  Circle: Nothing,
  Defs: Nothing,
  RadialGradient: Nothing,
  Stop: Nothing,
}));
vi.mock("uniwind", () => ({
  Uniwind: {},
  ScopedTheme: Children,
  ScopedVariables: Children,
  useResolveClassNames: () => ({}),
  useUniwind: () => ({ theme: "light" }),
}));
vi.mock("../../lib/mobileThemeRuntime", () => ({ getMobileUniwindThemeName: () => "light" }));
vi.mock("./appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    isReady: true,
    themeIds: state.themeIds,
    themeMode: state.themeMode,
    themeAppearance: "light",
    themeVariablesByAppearance: { light: {}, dark: {} },
    systemColorsAvailable: false,
    setThemeIdForAppearance: () => {},
    setThemeIdForBothAppearances: () => {},
    setThemeMode: () => {},
  }),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, selectable }: { children?: ReactNode; selectable?: boolean }) => (
    <span data-selectable={selectable}>{children}</span>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: Nothing }));

// The legal page.
vi.mock("./lib/legal-document-url", () => ({ LEGAL_URL: null }));
vi.mock("./components/SettingsLegalDocumentRouteScreen", () => ({
  SettingsLegalDocumentRouteScreen: Nothing,
}));
vi.mock("../../components/ui/SheetHeader", () => ({
  SheetHeader: (props: { title: string; accessibilityLabel: string; onClose: () => void }) => {
    state.close = props.onClose;
    return <header aria-label={props.accessibilityLabel}>{props.title}</header>;
  },
}));

// The Settings list.
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: state.goBack, navigate: () => {} }),
  useNavigationState: () => null,
}));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({}), useUser: () => ({}) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ state: "signed-out" }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../layout/workspace/navigation-tab-order", () => ({
  overflowNavigationTabs: () => [],
}));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  WORKSPACE_TAB_LABELS: {},
  WORKSPACE_TAB_ICONS: {},
  useNavigationTabOrder: () => [],
  useHiddenNavigationTabs: () => new Set(),
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  currentWorkspaceSelections: () => ({}),
}));
vi.mock("../layout/workspace/workspace-tab-navigation", () => ({
  rememberedSettingsPage: () => null,
}));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => () => {},
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () => null,
  useWorkspaceTabsSelector: () => undefined,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: Nothing }));
vi.mock("../../native/native-layout-metrics", () => ({ useNativeColumnLayoutMetrics: () => null }));
vi.mock("../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: {} }),
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnections: () => ({ savedConnectionsById: {} }),
}));
vi.mock("./components/SettingsRow", () => ({
  SettingsRow: ({ label, value }: { label: string; value?: string }) => (
    <p>{value === undefined ? label : `${label}: ${value}`}</p>
  ),
}));
vi.mock("./components/SettingsSection", async () => {
  const { createContext } = await import("react");
  return { SettingsSection: Children, SettingsSidebarContext: createContext(null) };
});
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({}),
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [],
    projectGroups: [],
    selectedProjectKey: null,
  }),
}));
vi.mock("../../components/ui/Pane", () => ({ usePaneRole: () => null }));
vi.mock("../layout/account-presentation", () => ({ openAccount: () => {} }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../gate/session", () => ({
  gateSessionAtom: {},
  HAS_GATE_ADDRESS: false,
  signOutOfGate: () => {},
}));
vi.mock("../../gate/directComputers", () => ({
  hasDirectComputerAtom: {},
  signOutRemovingDirect: () => {},
}));
vi.mock("../../gate/isGateApp", () => ({ isGateApp: false }));

// A provider's own settings.
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: Nothing }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: Nothing }));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: Nothing }));
vi.mock("../../components/ui/ListInputRow", () => ({ ListInputRow: Nothing }));
vi.mock("./ArgumentsSection", () => ({ ArgumentsSection: Nothing }));
vi.mock("./components/SettingsSwitchRow", () => ({ SettingsSwitchRow: Nothing }));

import { DEFAULT_MOBILE_THEME_ID, MOBILE_THEME_OPTIONS } from "../../lib/mobileTheme";
import { ThemeAppearanceSection } from "./appearance/sections/ThemeAppearanceSection";
import { ProviderConfigSections } from "./ProviderFields";
import { filterSettingsSections } from "./settings-search";
import { SettingsLegalRouteScreen } from "./SettingsLegalRouteScreen";
import { WorkspaceSettingsList } from "./SettingsRouteScreen";

beforeEach(() => {
  state.themeMode = "system";
  state.themeIds = { light: DEFAULT_MOBILE_THEME_ID, dark: DEFAULT_MOBILE_THEME_ID };
});

it.each([
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
])("says on the Appearance row that the app is set to %s", (mode, label) => {
  state.themeMode = mode;
  expect(renderToStaticMarkup(<WorkspaceSettingsList />)).toContain(`<p>Appearance: ${label}</p>`);
});

it("closes the legal page of a build that has no address", () => {
  const markup = renderToStaticMarkup(<SettingsLegalRouteScreen />);
  expect(markup).toContain('aria-label="Close legal document">Legal</header>');
  expect(markup).toContain("This build has no legal page.");
  state.close!();
  expect(state.goBack).toHaveBeenCalledOnce();
});

it("keeps the theme grid folded until it is asked for or a theme is in use", () => {
  const folded = renderToStaticMarkup(<ThemeAppearanceSection />);
  expect(folded).toContain('aria-label="Theme, MeshRouter" aria-expanded="false"');
  const other = MOBILE_THEME_OPTIONS.find(
    (theme) => theme.id !== DEFAULT_MOBILE_THEME_ID && theme.id !== "material-you",
  )!;
  state.themeIds = { light: other.id, dark: DEFAULT_MOBILE_THEME_ID };
  const open = renderToStaticMarkup(<ThemeAppearanceSection />);
  expect(open).toContain('aria-expanded="true"');
  expect(open.length).toBeGreaterThan(folded.length);
});

it.each([
  ["/opt/tools/a/very/long/way/to/bin/claude", true],
  ["claude", false],
])("shows %s whole under its field: %s", (value, whole) => {
  const description = {
    instance: { driver: "claudeAgent", config: {} },
    locks: undefined,
    configFields: [{ key: "binaryPath", label: "Binary path", control: "text" }],
  } as unknown as ComponentProps<typeof ProviderConfigSections>["description"];
  const markup = renderToStaticMarkup(
    <ProviderConfigSections
      description={description}
      locked={false}
      disabled={false}
      draft={
        { texts: { "config.binaryPath": value } } as unknown as ComponentProps<
          typeof ProviderConfigSections
        >["draft"]
      }
      problems={new Set()}
      onChangeText={() => {}}
      onChangeArguments={() => {}}
      onApply={() => {}}
      onPlaceSection={() => {}}
      onOpenSecret={() => {}}
    />,
  );
  expect(markup.includes(`data-selectable="true">${value}</span>`)).toBe(whole);
});

it.each([
  ["computers", "SettingsEnvironments"],
  ["environments", "SettingsEnvironments"],
  ["chat rows", "SettingsThreadRows"],
  ["thread rows", "SettingsThreadRows"],
  ["opening chats", "SettingsFollowUp"],
  ["storage on this phone", "SettingsAbout"],
])("finds %s in the settings search", (query, id) => {
  const row = {
    id,
    label: { SettingsEnvironments: "Computers", SettingsThreadRows: "Chat rows" }[id] ?? "Other",
  };
  expect(filterSettingsSections([{ rows: [row] }], query, mSource)).toHaveLength(1);
});
