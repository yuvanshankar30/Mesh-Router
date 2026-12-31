/* oxlint-disable meshrouter/no-mock-soup-in-tests -- real rows rendered to text; what they read and draw with is stood in */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { UsageLimitsReport } from "@meshrouter/contracts/providerUsageLimits";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const { Children, Nothing } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => children,
  Nothing: () => null,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Children,
  ScrollView: Children,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Pressable: ({
    children,
    testID,
    accessibilityValue,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityValue?: { text: string };
  }) => (
    <button data-testid={testID} aria-valuetext={accessibilityValue?.text}>
      {children}
    </button>
  ),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: unknown }) => <i data-symbol={String(name)} />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) => (
    <span data-lines={numberOfLines}>{children}</span>
  ),
}));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: Nothing }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0, useDeadlinePassed: () => false }));
vi.mock("@effect/atom-react", async () => {
  const { createContext } = await import("react");
  return {
    RegistryContext: createContext(null),
    useAtomMount: () => {},
    useAtomValue: (atom: { value?: unknown } | null) => atom?.value ?? null,
  };
});
vi.mock("../../state/preferences", () => ({ usageLimitsShowUsedAtom: {} }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    presentationsWithProvidersAtom: {},
    presentationAtom: () => ({}),
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { configValueAtom: () => ({}) },
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => () => {} }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: () => {} }));
vi.mock("./usageLimitsRefresh", () => ({
  limitsRefreshFailuresAtom: () => ({ value: [] }),
}));
vi.mock("../../native/v5-workspace-context", async () => {
  const { createContext } = await import("react");
  return { NativeWorkspaceTabActivityContext: createContext(null) };
});
vi.mock("../home/home-route-visibility", () => ({
  useAtomValueWhileVisible: () => new Map(),
}));

// The header's account button.
vi.mock("react-native-svg", () => ({ default: Children, Circle: Nothing }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("../../components/ui/Toolbar", () => ({
  Toolbar: Object.assign(Children, { Custom: Children }),
}));
vi.mock("../../gate/session", () => ({ gateSessionAtom: {} }));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  WORKSPACE_TAB_LABELS: { usage: "Usage" },
}));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => () => {},
}));

// A computer's row in the list.
vi.mock("../connection/ConnectionTraceId", () => ({ ConnectionTraceId: Nothing }));
vi.mock("../../components/ui/Button", () => ({ Button: Nothing }));
vi.mock("../../components/ui/IconButton", () => ({ IconButton: Nothing }));
vi.mock("../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: Nothing }));
vi.mock("../connection/ConnectionDiagnosisDetails", () => ({
  ConnectionDiagnosisDetails: Nothing,
  useConnectionDiagnosis: () => ({ diagnosis: null }),
}));
vi.mock("../connection/ConnectionFormField", () => ({ ConnectionFormField: Nothing }));
vi.mock("../connection/ConnectionStatusDot", () => ({
  ConnectionStatusDot: Nothing,
  EnvironmentConnectionIcon: Nothing,
}));
vi.mock("../connection/environmentStatusText", () => ({ environmentStatusText: () => "" }));

import { ConnectionEnvironmentRow } from "../connection/ConnectionEnvironmentRow";
import { AccountUsageToolbar } from "../home/AccountUsageButton";
import { SettingsProviderRow } from "../settings/components/SettingsProviderRow";
import { ComposerUsageLimits } from "../threads/ComposerUsageLimits";

const textsOf = (markup: string) =>
  markup
    .split(/<[^>]+>/)
    .map((text) => text.trim())
    .filter(Boolean);

it("names the account before its provider in /usage-limits, with the reset also at 100%", () => {
  const report = {
    createdAt: "2026-01-10T12:00:00.000Z",
    notices: [],
    accounts: [
      {
        id: "one",
        driver: "claudeAgent",
        label: "alex@example.com",
        limits: {
          checkedAt: "2026-01-10T11:00:00.000Z",
          windows: [
            {
              id: "five_hour",
              kind: "session",
              label: "5-hour",
              usedPercent: 0,
              resetsAt: "2026-01-10T15:00:00.000Z",
            },
          ],
        },
      },
    ],
  } as unknown as UsageLimitsReport;
  const markup = renderToStaticMarkup(
    <ComposerUsageLimits
      report={report}
      environmentId={EnvironmentId.make("env")}
      maxHeight={400}
      onClose={() => {}}
    />,
  );
  const texts = textsOf(markup);
  expect(texts.indexOf("alex")).toBeLessThan(texts.indexOf("Claude"));
  expect(texts).toContain("100% left");
  expect(texts).toContain("Resets in 3h 0m");
  expect(texts).toContain("No weekly limit reported");
  expect(markup).not.toContain("@");
});

it("has the account button in the header before anything is known", () => {
  const markup = renderToStaticMarkup(<AccountUsageToolbar />);
  expect(markup).toContain('data-testid="workspace-account"');
  expect(markup).toContain('data-symbol="person"');
  expect(markup).toContain('aria-valuetext="No usage data"');
});

it("gives a source's help four lines", () => {
  const markup = renderToStaticMarkup(
    <SettingsProviderRow
      icon={null}
      label="Example"
      description="How to sign this provider in."
      ready
      separated={false}
      onPress={() => {}}
    />,
  );
  expect(markup).toContain('data-lines="4">How to sign this provider in.</span>');
});

it.each([
  [false, true],
  [true, false],
])("cuts a long address to one line, except on the computer's own page (%s)", (whole, cut) => {
  const address = "https://a-long-computer-name.example.com:47900";
  const environment = {
    environmentId: EnvironmentId.make("env"),
    environmentLabel: "Laptop",
    displayUrl: address,
    isEnabled: true,
    connectionState: "connected",
    connectionError: null,
    connectionErrorTraceId: null,
    serverVersion: null,
  } as unknown as Parameters<typeof ConnectionEnvironmentRow>[0]["environment"];
  const markup = renderToStaticMarkup(
    <ConnectionEnvironmentRow
      environment={environment}
      expanded={false}
      wholeAddress={whole}
      onToggle={() => {}}
      onReconnect={() => {}}
      onRemove={() => {}}
      onSetEnabled={() => {}}
      onUpdate={async () => undefined as never}
    />,
  );
  expect(markup.includes(`data-lines="1">${address}</span>`)).toBe(cut);
});
