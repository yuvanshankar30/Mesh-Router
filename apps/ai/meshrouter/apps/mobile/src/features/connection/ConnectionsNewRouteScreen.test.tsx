import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children, Labelled, harness } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  Labelled: (props: {
    label?: string;
    accessibilityLabel?: string;
    onPress?: () => void;
    children?: ReactNode;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel ?? props.label}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  harness: {
    // The app-wide error slot other features (composer sends, branch refreshes) write to.
    pendingConnectionError: null as string | null,
    connectPress: vi.fn(),
    isFocused: true,
    navigation: {
      canGoBack: () => true,
      goBack: vi.fn(),
      dispatch: vi.fn(),
      isFocused: () => harness.isFocused,
    },
    leaveSettingsPage: vi.fn(),
    unseenComputersAtom: {},
    unseenComputers: null as string | null,
    gateSessionAtom: {},
    signedIn: true,
    haptics: vi.fn(async () => {}),
  },
}));

vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  View: Children,
  Pressable: Labelled,
  Platform: { OS: "ios" },
  Linking: { openSettings: vi.fn() },
  StyleSheet: { absoluteFill: {} },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  useIsFocused: () => harness.isFocused,
  useNavigation: () => harness.navigation,
  useRoute: () => ({ name: "ConnectionsNew" }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => {
    if (atom === harness.gateSessionAtom) return harness.signedIn;
    return atom === harness.unseenComputersAtom ? harness.unseenComputers : null;
  },
}));
vi.mock("../../gate/computers", () => ({ unseenComputersAtom: harness.unseenComputersAtom }));
vi.mock("../../gate/session", () => ({ gateSessionAtom: harness.gateSessionAtom }));
vi.mock("../../state/workspace", () => ({ useWorkspaceEnvironments: () => [] }));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ isLoaded: false, isSignedIn: false }) }));
vi.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [null, vi.fn()],
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: harness.haptics,
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({
  PLAIN_INPUT_LINE_STYLE: undefined,
  AppText: (props: { children?: ReactNode; numberOfLines?: number }) => (
    <span data-lines={props.numberOfLines}>{props.children}</span>
  ),
  AppTextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("../../components/ui/FrostedCutout", () => ({ FrostedCutout: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../settings/components/SettingsScreen", () => ({
  SettingsScreen: ({
    children,
    actions,
  }: {
    children?: ReactNode;
    actions?: ReadonlyArray<{ disabled?: boolean; onPress?: () => void }>;
  }) => (
    <>
      <button
        aria-label="submit"
        disabled={actions?.[0]?.disabled}
        onClick={actions?.[0]?.onPress}
      />
      {children}
    </>
  ),
}));
vi.mock("../settings/settings-navigation", () => ({
  leaveSettingsPage: harness.leaveSettingsPage,
  openSettings: vi.fn(),
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  workspaceHasColumns: () => false,
}));
vi.mock("../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("../layout/account-presentation", () => ({ openAccount: vi.fn() }));
vi.mock("./CloudEnvironmentRows", () => ({ CloudEnvironmentRows: () => null }));
vi.mock("./environmentSections", () => ({
  splitEnvironmentSections: () => ({ connectedCloudEnvironments: [] }),
}));
vi.mock("./devAutoConnect", () => ({
  autoConnectReport: () => ({ connecting: false, error: null }),
  devAutoConnectAttemptAtom: {},
  pairingLinksAllowed: () => __DEV__,
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  setPendingConnectionError: (message: string | null) => {
    harness.pendingConnectionError = message;
  },
  useRemoteConnections: () => ({
    connectionPairingUrl: "",
    connectedEnvironments: [],
    pairingConnectionError: harness.pendingConnectionError,
    onChangeConnectionPairingUrl: vi.fn(),
    onConnectPress: harness.connectPress,
    onSetEnvironmentEnabled: vi.fn(),
    onRemoveEnvironmentPress: vi.fn(),
  }),
}));
vi.mock("../../components/ui/Button", () => ({ Button: Labelled }));
vi.mock("../../components/ui/IconButton", () => ({ IconButton: Labelled }));
vi.mock("../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: Labelled }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { configValueAtom: () => null } }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationAtom: () => null },
}));
vi.mock("./ConnectionDiagnosisDetails", () => ({
  ConnectionDiagnosisDetails: () => null,
  useConnectionDiagnosis: () => ({ diagnosis: null }),
}));
vi.mock("./ConnectionFormField", () => ({ ConnectionFormField: Labelled }));
vi.mock("./ConnectionStatusDot", () => ({
  ConnectionStatusDot: () => null,
  EnvironmentConnectionIcon: () => null,
}));
vi.mock("./ConnectionTraceId", () => ({ ConnectionTraceId: () => null }));

import * as Dialog from "../../components/ui/Dialog";
import { ConnectionsNewRouteScreen } from "./ConnectionsNewRouteScreen";
import { LocalEnvironmentList } from "./LocalEnvironmentList";

it("splits a pasted pairing link and preserves the code during address edits", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  harness.pendingConnectionError = null;
  const container = document.createElement("div");
  const root = createRoot(container);

  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const address = container.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    const code = container.querySelector<HTMLInputElement>('input[aria-label="Code"]')!;
    const enter = (input: HTMLInputElement, value: string) => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    enter(code, "manual-code");
    enter(address, "  http://100.82.53.91:3773/pair#token=test-pairing-code\n");
    expect(address.value).toBe("http://100.82.53.91:3773");
    expect(code.value).toBe("test-pairing-code");

    enter(code, "replacement-code");
    for (const value of ["", "100.82.53.92:3773", "http://100.82.53.92:3773/"]) {
      enter(address, value);
      expect(address.value).toBe(value);
      expect(code.value).toBe("replacement-code");
    }
  } finally {
    act(() => root.unmount());
  }
});

it("says under Scan QR code what to do on a computer that has no screen", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    expect(container.textContent).toContain("choose Connect a phone.");
    expect(container.textContent).toContain("No screen there? Run its link command.");
  } finally {
    act(() => root.unmount());
  }
});

it("says which computers are off, and offers no way to remove one or change its address", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const environmentId = EnvironmentId.make("env-pc");
  const workshop = {
    environmentId,
    environmentLabel: "Workshop",
    displayUrl: "https://gate.test/env/pc/",
    isRelayManaged: false,
    isGate: true as boolean,
    isEnabled: true,
    isPinned: false,
    connectionState: "connected",
    connectionError: null,
    connectionErrorTraceId: null,
  } as const;
  const show = (environments: ReadonlyArray<typeof workshop>) =>
    act(() =>
      root.render(
        <LocalEnvironmentList
          environments={environments}
          expandedId={environmentId}
          onToggle={vi.fn()}
          onReconnect={vi.fn()}
          onRemove={vi.fn()}
          onSetEnabled={vi.fn()}
          onUpdate={vi.fn()}
        />,
      ),
    );
  try {
    show([]);
    expect(container.textContent).toContain("Looking for your computers.");
    harness.unseenComputers = "Workshop\nStudio";
    show([]);
    expect(container.textContent).toContain("Your computers are off: Workshop, Studio.");

    show([workshop]);
    // The port at an address's end is never cut.
    const address = [...container.querySelectorAll("span")].find(
      (one) => one.textContent === workshop.displayUrl,
    );
    expect(address?.hasAttribute("data-lines")).toBe(false);
    const labels = [...container.querySelectorAll("button")].map((one) =>
      one.getAttribute("aria-label"),
    );
    expect(labels).toContain("Reconnect environment");
    expect(labels).not.toContain("Remove environment");
    expect(labels).not.toContain("URL");
    expect(labels).not.toContain("Save");

    // One the person added themselves can be removed and have its address changed.
    show([{ ...workshop, isGate: false }]);
    const own = [...container.querySelectorAll("button")].map((one) =>
      one.getAttribute("aria-label"),
    );
    expect(own).toContain("Remove environment");
    expect(own).toContain("Save");

    // Signed out, there are no website computers to look for.
    harness.signedIn = false;
    show([]);
    expect(container.textContent).toContain("Add a computer to begin.");
    harness.signedIn = true;
  } finally {
    harness.unseenComputers = null;
    act(() => root.unmount());
  }
});

it("says plainly that MeshRouter did not answer and keeps the technical text one tap away", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  const technical =
    "Failed to fetch remote environment endpoint http://192.168.1.100:3773/.well-known/t3/environment (HttpClientError: Transport error).";
  const container = document.createElement("div");
  const root = createRoot(container);
  const submit = async (error: string) => {
    harness.connectPress.mockResolvedValueOnce({ ok: false, error });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="submit"]')!.click();
    });
  };

  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const address = container.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        address,
        "192.168.1.100:3773",
      );
      address.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await submit(technical);
    expect(container.textContent).toContain("MeshRouter did not answer at that address.");
    expect(container.textContent).not.toContain("HttpClientError");
    act(() => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Show technical details"]')!
        .click();
    });
    expect(Dialog.alert).toHaveBeenLastCalledWith("Technical details", technical);

    // Another web server at that address did answer.
    await submit(
      "Remote environment endpoint http://192.168.1.100:3773/.well-known/t3/environment returned undeclared status 404.",
    );
    expect(container.textContent).toContain("MeshRouter did not answer at that address.");
    expect(container.textContent).not.toContain("404");

    // Every other failure already says what happened.
    await submit("Invalid pairing credential.");
    expect(container.textContent).toContain("Invalid pairing credential.");
    expect(container.querySelector('button[aria-label="Show technical details"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
