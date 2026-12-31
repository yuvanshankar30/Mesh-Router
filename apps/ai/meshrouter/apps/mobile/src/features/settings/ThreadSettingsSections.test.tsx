/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real Labs screen; its native rows and the computers it reads are stood in */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { SettingsLabsRouteScreen } from "./ThreadSettingsSections";

const rows = vi.hoisted(() => [] as { label: string; onValueChange: (value: boolean) => void }[]);
const update = vi.hoisted(() => vi.fn());
const Pass = vi.hoisted(() => (props: { children?: ReactNode }) => <>{props.children}</>);

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, View: Pass }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({ _tag: "Success", value: { labsWarningAccepted: true } }),
}));
vi.mock("effect/reactivity/AsyncResult", () => ({ isSuccess: () => true }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Pass }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Pass }));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Pass }));
vi.mock("./components/AutoSettleDaysField", () => ({ AutoSettleDaysField: () => null }));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: (props: { title: string; children: ReactNode }) => (
    <section>
      <h2>{props.title}</h2>
      {props.children}
    </section>
  ),
}));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: (props: (typeof rows)[number]) => {
    rows.push(props);
    return <p>{props.label}</p>;
  },
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: [
      {
        environmentId: EnvironmentId.make("desk"),
        label: "Desk",
        connection: { phase: "connected" },
        serverConfig: { environment: { capabilities: {} }, settings: { workflowsEnabled: false } },
      },
    ],
  }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["desk"]),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { updateSettings: {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => update }));
vi.mock("../layout/workspace/usePhoneChatList", () => ({ usePhoneChatList: () => true }));
vi.mock("../threads/use-thread-list-shelf-preferences", () => ({
  resolveGroupByProject: () => false,
}));
vi.mock("./settings-environment-filter", () => ({ useSettingsEnvironmentFilter: () => ({}) }));
vi.mock("./settings-scoped-server", () => ({}));
vi.mock("./autoSettleSettingsSync", () => ({}));

it("turns workflows on for a computer from Labs", () => {
  const markup = renderToStaticMarkup(<SettingsLabsRouteScreen />);
  expect(markup).toContain("<h2>Beta: Workflows</h2><p>Desk</p></section>");
  expect(markup).toContain("Runs pause while this is off.");

  rows.at(-1)!.onValueChange(true);
  expect(update).toHaveBeenCalledWith({
    environmentId: "desk",
    input: { patch: { workflowsEnabled: true } },
  });
});
