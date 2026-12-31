import {
  newProviderEnvironments,
  newProviderOptions,
} from "@meshrouter/client-runtime/new-provider";
import { useMessages, T, useGT } from "gt-react-native";
import {
  type ProviderAccountRow,
  providerCellKey,
  providerRowNote,
  providerRowVersion,
  providersReadOnlyNote,
} from "@meshrouter/client-runtime/providers-matrix";
import { apiHarnessLabel } from "@meshrouter/client-runtime/api-accounts";
import { resolveProviderInstanceBadges } from "@meshrouter/client-runtime/state/provider-instance-display";
import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProviderInstanceIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { EnvironmentMatrix } from "./components/EnvironmentMatrix";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { AddProviderSheet } from "./AddProviderSheet";
import { TextGeneratorsSection } from "./TextGeneratorsSection";
import { ProvidersAdvancedSection } from "./ProvidersAdvancedSection";
import { UpdateAllProviders } from "./UpdateAllProviders";
import { UsageSourcesSection } from "./UsageSourcesSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { useProviderAccounts } from "./providers";
import { pushSettingsPage } from "./settings-navigation";

/** Settings → Providers: every account once, with its state on each environment. */
export function SettingsProviderAccountsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { scopeConfigPending } = useSettingsEnvironmentFilter();
  const { environments, online, rows, projectSelected } = useProviderAccounts();
  const { featured, more, agents } = newProviderOptions(
    newProviderEnvironments(online, projectSelected),
  );
  const canAdd = featured.length + more.length + agents.length > 0;
  const readOnly = providersReadOnlyNote(online);
  const [adding, setAdding] = useState(false);
  const badgeEntries = rows.map((row) => ({
    instanceId: row.key,
    displayName: row.cells[0]?.instance.explicitInstance?.displayName ?? row.name,
    driverKind: ProviderDriverKind.make(row.driver),
    apiProviderId: row.apiProviderId,
    accentColor: row.accentColor,
    enabled: row.cells.some((cell) => cell.enabled),
  }));
  const badges = resolveProviderInstanceBadges(badgeEntries);
  const insets = useSafeAreaInsets();
  const open = (row: ProviderAccountRow) => {
    const [cell, ...others] = row.cells;
    if (cell !== undefined && others.length === 0) {
      pushSettingsPage(navigation, "SettingsProvider", {
        environmentId: cell.environment.environmentId,
        instanceId: cell.instance.instanceId,
      });
    } else {
      pushSettingsPage(navigation, "SettingsProviderEnvironments", { accountKeys: row.keys });
    }
  };
  return (
    <SettingsScreen title={gt`Providers`} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-[24px] px-[16px] pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {online.length === 0 ? (
          <Text className="text-foreground-muted">
            {scopeConfigPending ? (
              <T>Loading…</T>
            ) : projectSelected ? (
              gt`Select a project with a checkout on a connected computer.`
            ) : (
              <T>Select a connected computer.</T>
            )}
          </Text>
        ) : (
          <>
            {projectSelected ? null : (
              <UpdateAllProviders
                // A failure belongs to the environments it ran on.
                key={environments.map(({ environmentId }) => environmentId).join()}
                environments={online}
              />
            )}
            <EnvironmentMatrix
              rows={rows}
              environments={online}
              renderIcon={(row) => (
                <ProviderAccountIcon row={row} badgeText={badges.get(row.key)} />
              )}
              aside={(row) => providerRowVersion(row, m)}
              note={(row) => {
                const note = providerRowNote(row, m);
                if (row.apiProviderId === undefined || note === null) return note;
                // An API account also says which program it runs on.
                const harness = apiHarnessLabel(ProviderDriverKind.make(row.driver), m);
                return { ...note, text: `${harness} · ${m(note.text)}` };
              }}
              onOpen={open}
              {...(readOnly === undefined ? {} : { footer: m(readOnly) })}
            >
              {rows.length > 0 ? null : (
                <Text textRole="body" className="px-4 py-3 text-foreground-muted">
                  {online.some(({ config }) => config === null)
                    ? gt`Loading…`
                    : gt`No providers configured.`}
                </Text>
              )}
              {canAdd ? (
                <SettingsActionRow
                  icon="plus"
                  label={gt({ context: "verb, adds a provider" })`Add provider`}
                  onPress={() => setAdding(true)}
                />
              ) : null}
            </EnvironmentMatrix>
          </>
        )}
        <UsageSourcesSection
          environments={environments}
          online={online}
          hidden={online.length === 0 || projectSelected}
        />
        <TextGeneratorsSection
          environments={environments}
          online={online}
          hidden={online.length === 0 || projectSelected}
        />
        {projectSelected ? null : <ProvidersAdvancedSection online={online} />}
      </ScreenScrollView>
      {adding ? (
        <AddProviderSheet
          environments={environments}
          // The sheet has left by now, so the new account's page can open.
          onClose={(added, environmentIds) => {
            setAdding(false);
            const [environmentId, ...others] = environmentIds;
            if (added === null || environmentId === undefined || !navigation.isFocused()) return;
            const { instanceId } = added;
            if (others.length === 0) {
              pushSettingsPage(navigation, "SettingsProvider", { environmentId, instanceId });
            } else {
              pushSettingsPage(navigation, "SettingsProviderEnvironments", {
                accountKeys: environmentIds.map((id) => providerCellKey(id, instanceId)),
              });
            }
          }}
        />
      ) : null}
    </SettingsScreen>
  );
}

/** An account's provider logo, with its initials (and accent color when set). */
function ProviderAccountIcon({
  row,
  badgeText,
}: {
  readonly row: ProviderAccountRow;
  readonly badgeText: string | undefined;
}) {
  return (
    <ProviderInstanceIcon
      provider={row.driver}
      iconUrl={row.iconUrl}
      apiProviderId={row.apiProviderId}
      displayName={row.cells[0]?.instance.explicitInstance?.displayName ?? row.name}
      accentColor={row.accentColor}
      showBadge={badgeText !== undefined}
      badgeText={badgeText}
      surfaceClassName="border-grouped-card"
      size={22}
    />
  );
}
