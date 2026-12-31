import { useAtomValue } from "@effect/atom-react";
import {
  canManageProviderAccount,
  deriveProviderInstanceRows,
  describeProviderInstance,
  isProviderSwitchFixed,
  planProviderInstanceRemoval,
  planProviderInstanceUpdate,
  providerInstanceFailureText,
  providerInstanceName,
  removedInstanceManagedAgent,
  settleProviderInstanceSave,
  withProviderAccentColor,
  withProviderDisplayName,
  withProviderEnabled,
  type ProviderInstanceDescription,
} from "@meshrouter/client-runtime/provider-instance-settings";
import { AuthProvidersManageScope, AuthSettingsWriteScope } from "@meshrouter/contracts/auth";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { useGT, useMessages } from "gt-react";
import { useId, useState, type FormEvent } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProviderSignInDialog } from "../onboarding/ProviderSignInDialog";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";
import { Field } from "./ApiAccountForm";
import { ManageApiAccountDialog, type ManageProps } from "./ManageApiAccountDialog";
import { ProviderAccentColorPicker } from "./ProviderAccentColorPicker";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

/** One saved provider or account: its name, color, sign-in, on or off, and removing it. */
export function ManageAccountDialog(props: ManageProps) {
  const { environmentId, instanceId } = props;
  const gt = useGT();
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? NO_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const [signingIn, setSigningIn] = useState(false);
  // The server drops a removed account before it answers, so the form keeps what it last showed.
  const [removing, setRemoving] = useState<ProviderInstanceDescription | null>(null);
  const saved = settings.providerInstances[instanceId];
  const [openedOnApi] = useState(saved?.apiProvider !== undefined);
  if (saved ? saved.apiProvider : openedOnApi) {
    return <ManageApiAccountDialog {...props} />;
  }
  const row = deriveProviderInstanceRows(settings, providers, instanceId).find(
    (candidate) => candidate.instanceId === instanceId,
  );
  const description =
    removing ??
    (row && config
      ? describeProviderInstance(
          { config: { ...config, settings }, providers, row, projectIds: null },
          m,
        )
      : null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <WizardPopup>
        {description ? (
          <ManageForm
            {...props}
            description={description}
            providers={providers}
            onSignIn={() => setSigningIn(true)}
            onRemoving={setRemoving}
          />
        ) : (
          <>
            <WizardHeader title={gt`Manage account`} />
            <WizardPanel>
              <p className="text-sm text-muted-foreground">{gt`This provider is no longer available on this device.`}</p>
            </WizardPanel>
            <WizardFooter>
              <Button size="sm" variant="ghost" onClick={props.onClose}>
                {gt`Close`}
              </Button>
            </WizardFooter>
          </>
        )}
      </WizardPopup>
      {signingIn && description ? (
        <ProviderSignInDialog
          environmentId={environmentId}
          environmentLabel={props.environmentLabel}
          instanceId={instanceId}
          name={description.name}
          onClose={() => setSigningIn(false)}
        />
      ) : null}
    </Dialog>
  );
}

function ManageForm({
  environmentId,
  environmentLabel,
  instanceId,
  description,
  providers,
  onClose,
  onSignIn,
  onRemoving,
}: ManageProps & {
  readonly description: ProviderInstanceDescription;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onSignIn: () => void;
  /** What to keep showing while the account is removed; null once that failed. */
  readonly onRemoving: (description: ProviderInstanceDescription | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const uninstallAgent = useAtomCommand(serverEnvironment.uninstallAcpRegistryManagedBinary, {
    reportFailure: false,
  });
  const settings = useEnvironmentSettings(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const { instance, provider, row, summary, enableDenial, removalDenial } = description;
  const savedName = instance.displayName ?? "";
  const savedColor = instance.accentColor ?? "";
  const savedEnabled = description.enablement.enabled;
  // Only what the person changed here, so a change made on another device meanwhile stays.
  const [nameDraft, setName] = useState<string>();
  const [colorDraft, setAccentColor] = useState<string>();
  const [enabledDraft, setEnabled] = useState<boolean>();
  const name = nameDraft ?? savedName;
  const accentColor = colorDraft ?? savedColor;
  const enabled = enabledDraft ?? savedEnabled;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed =
    name.trim() !== savedName || accentColor !== savedColor || enabled !== savedEnabled;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !changed || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    let next = withProviderAccentColor(withProviderDisplayName(instance, name), accentColor);
    if (enabled !== savedEnabled) next = withProviderEnabled(next, enabled);
    const { patch, providerInstanceMutation } = planProviderInstanceUpdate({
      settings,
      providers,
      instanceId,
      previous: instance,
      next,
      canWriteSettings: readEnvironmentScope(environmentId, AuthSettingsWriteScope),
    });
    setBusy(true);
    setError(null);
    const result = settleProviderInstanceSave(
      await persist(providerInstanceMutation, patch),
      providerInstanceMutation,
      m,
    );
    setBusy(false);
    if (!result.saved) return setError(result.error);
    toastManager.add({
      type: "success",
      title: gt`${{ provider: providerInstanceName(next) }} saved`,
    });
    onClose();
  };

  const remove = async () => {
    if (busy || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    const plan = planProviderInstanceRemoval(
      {
        settings,
        providers,
        row,
        canWriteSettings: readEnvironmentScope(environmentId, AuthSettingsWriteScope),
      },
      m,
    );
    const confirmed = await readLocalApi()?.dialogs.confirm(
      `${plan.question}\n${plan.consequence}`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    onRemoving(description);
    const result = await persist(plan.providerInstanceMutation, plan.patch);
    if (result._tag === "Failure") {
      onRemoving(null);
      setBusy(false);
      return setError(providerInstanceFailureText(result, m));
    }
    const agentId = row.isDefault ? null : removedInstanceManagedAgent(instance);
    const cleanup =
      agentId === null ? null : await uninstallAgent({ environmentId, input: { agentId } });
    setBusy(false);
    toastManager.add(
      cleanup?._tag === "Failure"
        ? { type: "warning", title: gt`Provider removed, but its installed files remain` }
        : { type: "success", title: gt`${{ provider: description.name }} removed` },
    );
    onClose();
  };

  return (
    <>
      <WizardHeader title={gt`Manage account`} />
      <WizardPanel>
        <form
          id={`${id}-form`}
          noValidate
          className="grid min-w-0 grid-cols-1 gap-4"
          onSubmit={(event) => void save(event)}
        >
          <div className="flex items-center gap-3">
            <ProviderInstanceIcon
              driverKind={row.driver}
              displayName={description.name}
              acpRegistryIconUrl={provider?.iconUrl}
              iconClassName="size-6"
            />
            <div className="min-w-0 flex-1">
              <p dir="auto" className="truncate text-sm font-semibold text-foreground">
                {description.name}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {summary.headline} · {environmentLabel}
              </p>
              {provider?.status === "error" && summary.detail ? (
                <p dir="auto" className="text-xs text-muted-foreground wrap-anywhere">
                  {summary.detail}
                </p>
              ) : null}
            </div>
            {canManage && savedEnabled && provider && canManageProviderAccount(provider) ? (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onSignIn}>
                {gt`Sign-in`}
              </Button>
            ) : null}
          </div>

          <Field label={gt({ context: "noun, display name" })`Name`} htmlFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              size="sm"
              value={name}
              placeholder={providerInstanceName({ driver: row.driver })}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>

          <ProviderAccentColorPicker
            displayName={description.name}
            value={accentColor}
            onCommit={setAccentColor}
          />

          <div className="grid gap-1">
            <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium text-foreground">
              {gt`Account on`}
              <Switch
                checked={enabled}
                disabled={
                  isProviderSwitchFixed(row.driver) || (!enabled && enableDenial !== undefined)
                }
                onCheckedChange={setEnabled}
              />
            </label>
            {!enabled && enableDenial !== undefined ? (
              <p className="text-xs text-muted-foreground">{enableDenial}</p>
            ) : null}
          </div>
        </form>
      </WizardPanel>
      {error !== null || !canManage || removalDenial !== undefined ? (
        <div className="px-6 pt-4">
          <Alert variant={error !== null ? "error" : "info"}>
            <AlertDescription>
              {error ??
                (canManage
                  ? removalDenial
                  : gt`This session can view providers but can't change their settings.`)}
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      <WizardFooter
        leading={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy || !canManage || removalDenial !== undefined}
            onClick={() => void remove()}
          >
            {gt`Remove account`}
          </Button>
        }
      >
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          {gt`Cancel`}
        </Button>
        <Button
          type="submit"
          form={`${id}-form`}
          size="sm"
          disabled={busy || !canManage || !changed}
        >
          {busy ? <Spinner aria-hidden /> : null}
          {gt`Save`}
        </Button>
      </WizardFooter>
    </>
  );
}
