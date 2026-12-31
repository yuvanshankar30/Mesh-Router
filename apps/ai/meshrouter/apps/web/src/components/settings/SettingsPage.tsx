import { useAtomValue } from "@effect/atom-react";
import {
  deriveProviderInstanceRows,
  describeProviderInstance,
  type ProviderInstanceDescription,
} from "@meshrouter/client-runtime/provider-instance-settings";
import { nativeLanguageName, SYSTEM_LANGUAGE } from "@meshrouter/client-runtime/locales";
import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { getApiProvider } from "@meshrouter/shared/apiProviders";
import { useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentSettings,
} from "../../hooks/useSettings";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { PluginsSettingsRow } from "../plugins/PluginRow";
import { useSlow } from "../plugins/usePluginChange";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";
import { ApiProviderMark } from "./ApiAccountForm";
import { ManageAccountDialog } from "./ManageAccountDialog";
import { settingsEnvironment } from "./SettingsPage.logic";
import { SettingsSection } from "./settingsLayout";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

export function SettingsPage() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const [chosenId, setChosenId] = useState<EnvironmentId | null>(null);
  const { online, offline, environment, unanswered } = settingsEnvironment(
    environments,
    chosenId,
    primaryEnvironmentId,
  );
  // What stands below a computer's settings waits a moment for them, so it does not jump.
  const late = useSlow(unanswered, 2000);
  // Stays on the first one shown: another coming online must not close an account being edited.
  // So must the first one coming back, once this page has moved on from it.
  if (environment && chosenId !== environment.environmentId) setChosenId(environment.environmentId);
  return (
    <AppRouteModal label={gt`Settings`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{gt`Settings`}</h1>
          {environment && online.some((other) => other !== environment) ? (
            <Select
              value={environment.environmentId}
              onValueChange={(id) => {
                if (id !== null) setChosenId(id);
              }}
            >
              <SelectTrigger
                aria-label={gt`Computer`}
                size="compact"
                variant="ghost"
                className="w-auto min-w-0"
              >
                <SelectValue>{environment.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {online.map(({ environmentId, label }) => (
                  <SelectItem key={environmentId} value={environmentId}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer>
            {environment ? (
              <ProvidersSettings
                key={environment.environmentId}
                environmentId={environment.environmentId}
                environmentLabel={environment.label}
              />
            ) : offline.length === 0 && (!unanswered || late) ? (
              <p className="text-sm text-muted-foreground">
                {gt`Connect a computer to see its providers.`}
              </p>
            ) : null}
            {environment ? <PluginsSettingsRow environmentId={environment.environmentId} /> : null}
            {offline.map((computer) => (
              <div key={computer.environmentId} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                  {gt`${{ environment: computer.label }} is offline`}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void retryEnvironment(computer.environmentId);
                  }}
                >
                  {gt`Retry now`}
                </Button>
              </div>
            ))}
            {unanswered && !late ? null : <LanguageSettings />}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

function LanguageSettings() {
  const gt = useGT();
  const saved = useClientSettings((settings) => settings.language);
  // As the app reads it: a language it does not have follows the system.
  const language = SUPPORTED_LOCALES.includes(saved) ? saved : SYSTEM_LANGUAGE;
  const nameOf = (value: string) =>
    value === SYSTEM_LANGUAGE ? gt`System default` : nativeLanguageName(value);
  return (
    <SettingsSection title={gt`Language`} hideTitle>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {gt`Language`}
        </span>
        <Select
          value={language}
          onValueChange={(next) => {
            if (next !== null) void updateClientSettings({ language: next });
          }}
        >
          <SelectTrigger aria-label={gt`Language`} size="sm" className="w-auto min-w-0">
            <SelectValue>{nameOf(language)}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {[SYSTEM_LANGUAGE, ...SUPPORTED_LOCALES].map((value) => (
              <SelectItem key={value} value={value}>
                {nameOf(value)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    </SettingsSection>
  );
}

function ProvidersSettings({
  environmentId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? NO_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [managing, setManaging] = useState<ProviderInstanceId | null>(null);
  const [adding, setAdding] = useState(false);
  if (config === null) return null;
  const accounts = deriveProviderInstanceRows(settings, providers).map((row) =>
    describeProviderInstance(
      { config: { ...config, settings }, providers, row, projectIds: null },
      m,
    ),
  );
  const canAdd = canManage && config.managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const list = (entries: typeof accounts) =>
    entries.map((account) => (
      <ProviderRow
        key={account.row.instanceId}
        account={account}
        onManage={() => setManaging(account.row.instanceId)}
      />
    ));
  const on = accounts.filter(({ enablement }) => enablement.enabled);
  const off = accounts.filter(({ enablement }) => !enablement.enabled);
  return (
    <>
      <SettingsSection
        title={gt`Providers`}
        description={
          canManage
            ? gt`Accounts and API keys on ${{ computer: environmentLabel }}.`
            : gt`This session can view providers but can't change their settings.`
        }
        headerAction={
          canAdd ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <PlusIcon aria-hidden />
              {gt`Add provider`}
            </Button>
          ) : null
        }
      >
        {on.length > 0 ? (
          list(on)
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">{gt`No provider is on.`}</p>
        )}
      </SettingsSection>
      {off.length > 0 ? (
        <SettingsSection title={gt`Turned off`}>{list(off)}</SettingsSection>
      ) : null}
      {managing !== null ? (
        <ManageAccountDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          instanceId={managing}
          onClose={() => setManaging(null)}
        />
      ) : null}
      {adding ? (
        <AddProviderInstanceDialog
          open
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          onOpenChange={(open) => {
            if (!open) setAdding(false);
          }}
        />
      ) : null}
    </>
  );
}

function ProviderRow({
  account,
  onManage,
}: {
  readonly account: ProviderInstanceDescription;
  readonly onManage: () => void;
}) {
  const gt = useGT();
  const { instance, provider, row, summary } = account;
  const api = instance.apiProvider;
  const name = api
    ? (instance.displayName ?? getApiProvider(api.id)?.name ?? api.id)
    : account.name;
  return (
    <div data-provider-row={row.instanceId} className="flex items-center gap-3 px-4 py-3">
      {api ? (
        <ApiProviderMark
          providerId={api.id}
          name={name}
          harness={row.driver}
          accentColor={instance.accentColor}
        />
      ) : (
        <ProviderInstanceIcon
          driverKind={row.driver}
          displayName={name}
          accentColor={instance.accentColor}
          acpRegistryIconUrl={provider?.iconUrl}
          showBadge={instance.accentColor !== undefined}
        />
      )}
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-sm font-medium text-foreground">
          {name}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{summary.headline}</span>
        {provider?.status === "error" && summary.detail ? (
          <span dir="auto" className="block text-xs text-muted-foreground wrap-anywhere">
            {summary.detail}
          </span>
        ) : null}
      </span>
      <Button size="sm" variant="outline" aria-label={gt`Manage ${{ name }}`} onClick={onManage}>
        {gt({ context: "verb, opens an account's settings" })`Manage`}
      </Button>
    </div>
  );
}
