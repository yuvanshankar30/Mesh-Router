import {
  apiAccountCheckInput,
  apiAccountHarnesses,
  apiAccountModelsOf,
  apiAccountsRunOnPi,
  apiHarnessLabel,
  apiHarnessOfAccount,
  apiProgramName,
  isApiProgramMissing,
  savedApiModelChoice,
  withApiAccountAddress,
  withApiAccountHarness,
  withApiAccountKey,
  withApiAccountModels,
  withFoundModels,
} from "@meshrouter/client-runtime/api-accounts";
import { useAtomValue } from "@effect/atom-react";
import { missingApiProgramNote } from "@meshrouter/client-runtime/new-provider";
import { thrownErrorMessage } from "@meshrouter/client-runtime/errors";
import { withProviderAccentColor } from "@meshrouter/client-runtime/provider-instance-settings";
import { squashAtomCommandFailure } from "@meshrouter/client-runtime/state/runtime";
import { API_ACCOUNT_KEY_VARIABLE } from "@meshrouter/contracts/apiProvider";
import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type {
  ProviderInstanceConfig,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import {
  accountUsesSmallestContextWindow,
  getApiProvider,
  resolveApiProviderEndpoint,
} from "@meshrouter/shared/apiProviders";
import { useGT, useMessages } from "gt-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";
import { AddressHint, ApiProviderMark, CheckButton, CheckStatus, Field } from "./ApiAccountForm";
import { ApiHarnessChoice } from "./ApiHarnessChoice";
import { ApiModelPicker } from "./ApiModelPicker";
import { PiInstallHint } from "./PiInstallHint";
import { ProviderAccentColorPicker } from "./ProviderAccentColorPicker";
import { SecretInput } from "./SecretInput";
import { useApiProviderCheck } from "./useApiProviderCheck";

export interface ManageProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly onClose: () => void;
  /** A new key was saved, so an earlier key error on the thread is out of date. */
  readonly onKeySaved?: ((instanceId: ProviderInstanceId) => void) | undefined;
}

/** One saved API account: name, key, models, address, on or off, and removing it. */
export function ManageApiAccountDialog(props: ManageProps) {
  const gt = useGT();
  const settings = useEnvironmentSettings(props.environmentId);
  // The server drops a removed account before it answers, so the form keeps what it last showed.
  const [removing, setRemoving] = useState<ProviderInstanceConfig | null>(null);
  const instance = removing ?? settings.providerInstances[props.instanceId];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <WizardPopup>
        {instance?.apiProvider ? (
          <ManageForm {...props} instance={instance} onRemoving={setRemoving} />
        ) : (
          <>
            <WizardHeader title={gt`Manage account`} />
            <WizardPanel>
              <p className="text-sm text-muted-foreground">{gt`That API account no longer exists.`}</p>
            </WizardPanel>
            <WizardFooter>
              <Button size="sm" variant="ghost" onClick={props.onClose}>
                {gt`Close`}
              </Button>
            </WizardFooter>
          </>
        )}
      </WizardPopup>
    </Dialog>
  );
}

function ManageForm({
  environmentId,
  environmentLabel,
  instanceId,
  instance,
  onClose,
  onKeySaved,
  onRemoving,
}: ManageProps & {
  readonly instance: ProviderInstanceConfig;
  /** What to keep showing while the account is removed; null once that failed. */
  readonly onRemoving: (instance: ProviderInstanceConfig | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const { check, reset, start } = useApiProviderCheck(environmentId);
  const providerId = instance.apiProvider!.id;
  const provider = getApiProvider(providerId);
  const providerName = provider?.name ?? providerId;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const savedHarness = apiHarnessOfAccount(instance.driver);
  // Only what the person changed here, so a change made on another device meanwhile stays.
  const [harnessDraft, setHarness] = useState<typeof savedHarness>();
  const harness = harnessDraft ?? savedHarness;
  const onPi = apiAccountsRunOnPi(config);
  const harnesses = apiAccountHarnesses(providerId, onPi);
  const savedProvider = providers?.find((entry) => entry.instanceId === instanceId);
  // The saved account reports for itself; a program only chosen here is judged by the others.
  const piMissing =
    harness === "pi" &&
    (savedHarness === "pi"
      ? savedProvider !== undefined && isApiProgramMissing(savedProvider)
      : missingApiProgramNote(
          { providers: providers ?? [], config, label: environmentLabel },
          harness,
        ) !== null);
  const editableAddress = provider !== undefined && provider.address !== "fixed";
  const savedName = instance.displayName ?? providerName;
  const savedAddress =
    instance.apiProvider!.baseUrl ?? (editableAddress ? (provider.chatBaseUrl ?? "") : "");
  const hasKey = (instance.environment ?? []).some(
    (variable) => variable.name === API_ACCOUNT_KEY_VARIABLE,
  );
  const savedModels = apiAccountModelsOf(instance);

  const [nameDraft, setName] = useState<string>();
  const name = nameDraft ?? savedName;
  const [colorDraft, setAccentColor] = useState<string>();
  const accentColor = colorDraft ?? instance.accentColor ?? "";
  const [enabledDraft, setEnabled] = useState<boolean>();
  const enabled = enabledDraft ?? instance.enabled !== false;
  const [choiceDraft, setChoice] = useState<ReturnType<typeof savedApiModelChoice>>();
  const choice = choiceDraft ?? savedApiModelChoice(instance);
  const { models } = choice;
  const [addressDraft, setAddress] = useState<string>();
  const address = addressDraft ?? savedAddress;
  const [changingKey, setChangingKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const keyRef = useRef<HTMLInputElement>(null);

  const addressChanged = editableAddress && address.trim() !== savedAddress;
  const showKeyField = changingKey || (addressChanged && hasKey);
  // A key typed for a new address is out of sight, and not saved, once the saved address is back.
  const keyChanged = showKeyField && apiKey.trim() !== "";
  const addressProblem =
    addressChanged &&
    !resolveApiProviderEndpoint({ id: providerId, baseUrl: address.trim() }, harness).ok;
  const missingKey = addressChanged && hasKey && !keyChanged;
  const modelsChanged =
    models.length !== savedModels.length ||
    models.some((model, index) => model.id !== savedModels[index]?.id);
  // An empty name goes back to the provider's own.
  const nextName = name.trim() || providerName;
  const nameChanged = nextName !== savedName;
  const colorChanged = accentColor !== (instance.accentColor ?? "");
  const enabledChanged = enabled !== (instance.enabled !== false);
  const harnessChanged = harness !== savedHarness;
  const changed =
    nameChanged ||
    colorChanged ||
    enabledChanged ||
    harnessChanged ||
    modelsChanged ||
    addressChanged ||
    keyChanged;
  // A new key or address is saved only after it was checked.
  const needsCheck = addressChanged || keyChanged;
  const unreachable =
    check.state === "failed" && (check.reason === "unreachable" || check.reason === "timeout");
  const valid = changed && !addressProblem && !missingKey && models.length > 0;
  const canSave = valid && (!needsCheck || check.state === "ok");

  const runCheck = () => {
    if (busy || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    void start(
      addressChanged
        ? apiAccountCheckInput({
            providerId,
            harness,
            baseUrl: address,
            apiKey,
          })
        : { type: "saved", instanceId, ...(keyChanged ? { apiKey: apiKey.trim() } : {}) },
      {
        // At the saved address every saved model stays, whether or not the list has it.
        found: (found) =>
          setChoice((current = choice) =>
            withFoundModels(addressChanged ? current : { ...current, listed: [] }, found),
          ),
        badKey: () => keyRef.current?.focus(),
      },
    );
  };

  const fail = (error: unknown) =>
    setSaveError(
      error instanceof Error
        ? (thrownErrorMessage(error, m) ?? error.message)
        : gt`The settings update failed.`,
    );

  const save = async () => {
    if (busy || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    let next: ProviderInstanceConfig = {
      ...instance,
      ...(enabledChanged ? { enabled } : {}),
      ...(nameChanged ? { displayName: nextName } : {}),
    };
    if (colorChanged) next = withProviderAccentColor(next, accentColor);
    if (modelsChanged) next = withApiAccountModels(next, models);
    if (harnessChanged) next = withApiAccountHarness(next, harness);
    if (addressChanged) next = withApiAccountAddress(next, address, apiKey);
    else if (keyChanged) next = withApiAccountKey(next, apiKey);
    setBusy(true);
    setSaveError(null);
    const result = await persist({ operation: "upsert", instanceId, instance: next });
    setBusy(false);
    if (result._tag === "Failure") return fail(squashAtomCommandFailure(result));
    toastManager.add({
      type: "success",
      title: gt`${{ provider: nextName }} saved`,
    });
    if (keyChanged) onKeySaved?.(instanceId);
    onClose();
  };

  const remove = async () => {
    if (busy || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt`Remove ${{ name: savedName }}? Its API key is deleted from ${{ computer: environmentLabel }}. Chats stay, but need another account to continue.`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setBusy(true);
    setSaveError(null);
    onRemoving(instance);
    const result = await persist({ operation: "remove", instanceId });
    setBusy(false);
    if (result._tag === "Failure") {
      onRemoving(null);
      return fail(squashAtomCommandFailure(result));
    }
    toastManager.add({ type: "success", title: gt`${{ provider: savedName }} removed` });
    onClose();
  };

  // A browser drops Enter while Save is disabled, so the checked fields handle it themselves.
  const submit = (event: { readonly preventDefault: () => void }) => {
    event.preventDefault();
    if (canSave) void save();
    else if (needsCheck && valid) runCheck();
  };
  const submitOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) submit(event);
  };

  return (
    <>
      <WizardHeader title={gt`Manage account`} />
      <WizardPanel>
        <form
          id={`${id}-form`}
          noValidate
          className="grid min-w-0 grid-cols-1 gap-4"
          onSubmit={submit}
        >
          <div className="flex items-center gap-3">
            <ApiProviderMark
              providerId={providerId}
              name={savedName}
              accentColor={accentColor}
              harness={harness}
              className="size-6"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{providerName}</p>
              <p className="truncate text-xs text-muted-foreground">
                {apiHarnessLabel(harness, m)}
              </p>
            </div>
          </div>

          <Field label={gt({ context: "noun, display name" })`Name`} htmlFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              size="sm"
              value={name}
              placeholder={providerName}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>

          <ProviderAccentColorPicker
            displayName={savedName}
            value={accentColor}
            onCommit={setAccentColor}
          />

          {editableAddress ? (
            <Field label={gt`Address`} htmlFor={`${id}-address`}>
              <Input
                id={`${id}-address`}
                dir="ltr"
                size="sm"
                type="url"
                inputMode="url"
                spellCheck={false}
                autoCapitalize="off"
                aria-invalid={addressProblem}
                value={address}
                onChange={(event) => {
                  reset();
                  setAddress(event.target.value);
                }}
                onKeyDown={submitOnEnter}
              />
              {addressProblem ? (
                <p role="alert" className="text-xs text-destructive">
                  {gt`Use an https address, or http only for an address on your own network.`}
                </p>
              ) : null}
              {missingKey ? (
                <p className="text-xs text-muted-foreground">{gt`Enter the key again to use a new address.`}</p>
              ) : null}
              <AddressHint provider={provider} environmentLabel={environmentLabel} />
            </Field>
          ) : null}

          {provider ? (
            <ApiHarnessChoice
              provider={provider}
              harnesses={harnesses}
              value={harness}
              environmentLabel={environmentLabel}
              runsOnPi={config === null || onPi}
              onChange={(next) => {
                reset();
                setHarness(next);
              }}
            >
              {harnessChanged ? (
                <p className="text-xs text-warning-foreground">
                  {gt`Chats on this account carry on in ${{ program: apiProgramName(harness) }}. Each gets a summary of the chat so far. A reply that is running now may stop.`}
                </p>
              ) : null}
              {piMissing ? (
                <PiInstallHint
                  environmentId={environmentId}
                  environmentLabel={environmentLabel}
                  // Not saved on Pi yet: the other Pi accounts say whether it is installed.
                  instanceId={savedHarness === "pi" ? instanceId : undefined}
                />
              ) : null}
            </ApiHarnessChoice>
          ) : null}

          <div className="grid min-w-0 gap-1.5">
            <span className="text-sm font-medium text-foreground">{gt`API key`}</span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {hasKey
                  ? gt({ context: "an API key is stored" })`Saved`
                  : gt({ context: "no API key is stored" })`None`}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-expanded={showKeyField}
                disabled={!canManage || (addressChanged && hasKey)}
                onClick={() => {
                  reset();
                  setApiKey("");
                  setChangingKey((open) => !open);
                }}
              >
                {showKeyField && !addressChanged
                  ? gt`Keep current key`
                  : hasKey
                    ? gt`Change key`
                    : gt`Add key`}
              </Button>
            </div>
            {showKeyField ? (
              <SecretInput
                ref={keyRef}
                size="sm"
                autoFocus={changingKey}
                aria-label={gt`New API key`}
                aria-describedby={`${id}-status`}
                aria-invalid={check.state === "failed" && check.reason === "badKey"}
                placeholder={gt`Paste your API key`}
                value={apiKey}
                onChange={(event) => {
                  reset();
                  setApiKey(event.target.value);
                }}
                onKeyDown={submitOnEnter}
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CheckButton
                checking={check.state === "checking"}
                disabled={!canManage || addressProblem || missingKey}
                onCheck={runCheck}
              >
                {!needsCheck
                  ? gt`Find models`
                  : hasKey || keyChanged
                    ? gt`Check key`
                    : gt`Check connection`}
              </CheckButton>
              <CheckStatus
                id={`${id}-status`}
                providerId={providerId}
                hasKey={hasKey || keyChanged}
                check={check}
              />
            </div>
            {needsCheck ? (
              <p className="text-xs text-warning-foreground">
                {gt`Chats running on this account will stop.`}
              </p>
            ) : null}
          </div>

          <ApiModelPicker
            found={check.state === "ok" ? check.models : []}
            chosen={models}
            onChange={(next) => setChoice((current = choice) => ({ ...current, models: next }))}
            problem={models.length === 0 ? gt`Choose at least one model.` : null}
            usesSmallestContext={
              provider !== undefined && accountUsesSmallestContextWindow(provider, harness)
            }
          />

          <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium text-foreground">
            {gt`Account on`}
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
        </form>
      </WizardPanel>
      {saveError !== null || !canManage ? (
        <div className="px-6 pt-4">
          <Alert variant={saveError !== null ? "error" : "info"}>
            <AlertDescription>
              {saveError ?? gt`This session can view providers but can't change their settings.`}
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      <WizardFooter
        leading={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy || !canManage}
            onClick={() => void remove()}
          >
            {gt`Remove account`}
          </Button>
        }
      >
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          {gt`Cancel`}
        </Button>
        {valid && needsCheck && unreachable ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canManage}
            onClick={() => void save()}
          >
            {gt`Save anyway`}
          </Button>
        ) : null}
        <Button
          type="submit"
          form={`${id}-form`}
          size="sm"
          disabled={busy || !canManage || !canSave}
        >
          {busy ? <Spinner aria-hidden /> : null}
          {gt`Save`}
        </Button>
      </WizardFooter>
    </>
  );
}
