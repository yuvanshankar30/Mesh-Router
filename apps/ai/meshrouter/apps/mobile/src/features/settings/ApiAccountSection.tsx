import {
  apiAccountCheckMessage,
  apiAccountHarnesses,
  apiAccountModelsOf,
  apiAccountProblems,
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
  type ApiAccountDraft,
} from "@meshrouter/client-runtime/api-accounts";
import { API_ACCOUNT_KEY_VARIABLE } from "@meshrouter/contracts/apiProvider";
import type {
  ProviderInstanceConfig,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { accountUsesSmallestContextWindow, getApiProvider } from "@meshrouter/shared/apiProviders";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@meshrouter/client-runtime/state/provider-instance-display";
import { ProviderInstanceIcon } from "../../components/ProviderIcon";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetFormScrollView } from "../../components/ui/SheetFormScrollView";
import {
  ApiHarnessSection,
  ApiKeyFields,
  ApiModelSections,
  useApiKeyCheck,
  usePiInstallText,
} from "./ApiAccountDetails";
import { SettingsSection } from "./components/SettingsSection";
import type { SettingsTarget } from "./settings-environment-filter";

type Edit = "key" | "address" | "models" | "program";
type Save = (next: ProviderInstanceConfig) => Promise<{ saved: boolean; error: string | null }>;

interface ApiAccountProps {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId;
  readonly instance: ProviderInstanceConfig;
  /** What the computer says about this account, once it has. */
  readonly provider: ServerProvider | undefined;
  readonly disabled: boolean;
  readonly save: Save;
}

/** What can be changed on a saved API account. */
export function ApiAccountSection(props: ApiAccountProps) {
  const gt = useGT();
  const m = useMessages();
  const { instance, disabled } = props;
  const [edit, setEdit] = useState<Edit | null>(null);
  const providerId = instance.apiProvider?.id ?? "";
  const provider = getApiProvider(providerId);
  const hasKey = (instance.environment ?? []).some(
    (variable) => variable.name === API_ACCOUNT_KEY_VARIABLE,
  );
  const count = apiAccountModelsOf(instance).length;
  const piInstallText = usePiInstallText();
  const piMissing =
    instance.driver === "pi" && props.provider !== undefined && isApiProgramMissing(props.provider);
  const displayName = resolveProviderInstanceDisplayName({
    instanceId: props.instanceId,
    driver: instance.driver,
    displayName: instance.displayName ?? provider?.name ?? providerId,
  });
  const accentColor = normalizeProviderAccentColor(instance.accentColor);
  const showBadge = shouldShowInstanceBadge(
    {
      driverKind: instance.driver,
      apiProviderId: providerId || undefined,
      accentColor,
      enabled: instance.enabled ?? true,
    },
    [],
  );
  return (
    <>
      <SettingsSection
        separated
        title={gt`API account`}
        {...(piMissing
          ? { footer: piInstallText(props.environment.label, props.environment.serverConfig) }
          : {})}
      >
        <ListRowLayout
          leading={
            <ProviderInstanceIcon
              provider={instance.driver}
              apiProviderId={providerId}
              displayName={displayName}
              accentColor={accentColor}
              showBadge={showBadge}
              surfaceClassName="border-grouped-card"
              size={22}
            />
          }
          label={provider?.name ?? providerId}
          description={apiHarnessLabel(instance.driver, m)}
        />
        <ListRowLayout
          label={gt`API key`}
          detail={
            hasKey
              ? gt({ context: "a secret value is stored" })`Saved`
              : gt({ context: "a secret value is not stored" })`Not set`
          }
        />
        <ListActionRow
          icon="key"
          label={gt`Change key`}
          disabled={disabled}
          onPress={() => setEdit("key")}
        />
        {provider?.address === "fixed" ? null : (
          <ListRow
            label={gt`Address`}
            description={instance.apiProvider?.baseUrl ?? provider?.chatBaseUrl ?? undefined}
            disabled={disabled}
            onPress={() => setEdit("address")}
          />
        )}
        <ListRow
          label={gt`Run it with`}
          detail={apiProgramName(instance.driver)}
          disabled={disabled}
          onPress={() => setEdit("program")}
        />
        <ListRow
          label={gt`Models`}
          detail={String(count)}
          disabled={disabled}
          onPress={() => setEdit("models")}
        />
      </SettingsSection>
      {edit === null ? null : (
        <ApiAccountSheet {...props} hasKey={hasKey} edit={edit} onClose={() => setEdit(null)} />
      )}
    </>
  );
}

function ApiAccountSheet(
  props: ApiAccountProps & {
    readonly hasKey: boolean;
    readonly edit: Edit;
    readonly onClose: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { environment, instanceId, instance, hasKey, edit } = props;
  const checker = useApiKeyCheck();
  const { check } = checker;
  const providerId = instance.apiProvider?.id ?? "";
  const provider = getApiProvider(providerId);
  const savedHarness = apiHarnessOfAccount(instance.driver);
  const [harness, setHarness] = useState(savedHarness);
  const onPi = apiAccountsRunOnPi(environment.serverConfig);
  const [apiKey, setApiKey] = useState("");
  const savedUrl = instance.apiProvider?.baseUrl ?? provider?.chatBaseUrl ?? "";
  const [baseUrl, setBaseUrl] = useState(savedUrl);
  const [choice, setChoice] = useState(() => savedApiModelChoice(instance));
  const { models } = choice;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft: ApiAccountDraft = {
    ...choice,
    harness,
    baseUrl,
    apiKey,
    name: null,
  };
  const problems = apiAccountProblems(draft, check, false, m);
  const passed =
    check.state === "ok" ||
    (check.state === "failed" && (check.reason === "unreachable" || check.reason === "timeout"));
  // An empty field would remove the saved key, which is only ever sent to the address it was
  // saved for, so a new key or address needs one typed.
  const addressChanged = edit === "address" && baseUrl.trim() !== savedUrl;
  const needsKey =
    apiKey.trim() === "" &&
    (edit === "key" ||
      (addressChanged && hasKey) ||
      (edit === "address" && !hasKey && provider?.keyRequired === true));
  const programChanged = harness !== savedHarness;
  const canCheck =
    !saving &&
    check.state !== "checking" &&
    (edit === "models" || (!needsKey && problems.address === null));
  const runCheck = async () => {
    if (!canCheck) return;
    const answer = await checker.run(
      environment.environmentId,
      // A saved account is only checked at its saved address.
      addressChanged
        ? {
            type: "new",
            providerId,
            harness,
            apiKey: apiKey.trim(),
            baseUrl: baseUrl.trim(),
          }
        : {
            type: "saved",
            instanceId,
            ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          },
    );
    if (answer?.state !== "ok") return;
    // At the saved address every saved model stays, whether or not the list has it.
    setChoice((current) =>
      withFoundModels(addressChanged ? current : { ...current, listed: [] }, answer.models),
    );
  };
  const submit = async () => {
    setSaving(true);
    setError(null);
    const { saved, error } = await props.save(
      edit === "program"
        ? withApiAccountHarness(instance, harness)
        : edit === "models"
          ? withApiAccountModels(instance, models)
          : edit === "key"
            ? withApiAccountKey(instance, apiKey)
            : withApiAccountModels(withApiAccountAddress(instance, baseUrl, apiKey), models),
    );
    setSaving(false);
    if (saved) props.onClose();
    else setError(error);
  };
  const message =
    apiAccountCheckMessage({ providerId, hasKey: hasKey || apiKey.trim() !== "" }, check, m) ??
    undefined;
  return (
    <Sheet
      title={
        edit === "key"
          ? gt`Change key`
          : edit === "address"
            ? gt`Address`
            : edit === "program"
              ? gt`Run it with`
              : gt`Models`
      }
      fullHeight
      dismissDisabled={saving}
      confirm={{
        label: gt`Save`,
        loading: saving,
        disabled:
          edit === "program"
            ? !programChanged
            : (edit !== "key" && models.length === 0) ||
              (edit !== "models" &&
                (!passed || needsKey || (!addressChanged && apiKey.trim() === ""))),
        onPress: () => void submit(),
      }}
      onClose={props.onClose}
    >
      <SheetFormScrollView>
        {edit === "program" ? (
          <ApiHarnessSection
            providerId={providerId}
            harnesses={apiAccountHarnesses(providerId, onPi)}
            value={harness}
            computerName={environment.label}
            runsOnPi={onPi}
            disabled={saving}
            status={error ?? undefined}
            note={
              programChanged
                ? gt`Chats on this account carry on in ${{ program: apiProgramName(harness) }}. Each gets a summary of the chat so far. A reply that is running now may stop.`
                : undefined
            }
            onChange={setHarness}
          />
        ) : (
          <>
            {edit === "models" ? null : (
              <ApiKeyFields
                providerId={providerId}
                computerName={environment.label}
                baseUrl={baseUrl}
                apiKey={apiKey}
                showAddress={edit === "address"}
                addressProblem={baseUrl ? (problems.address ?? undefined) : undefined}
                addressFooter={hasKey ? gt`Enter the key again to use a new address.` : undefined}
                disabled={saving}
                onChangeAddress={(next) => {
                  checker.reset();
                  setBaseUrl(next);
                }}
                onChangeKey={(next) => {
                  checker.reset();
                  setApiKey(next);
                }}
                onSubmitKey={() => void runCheck()}
              />
            )}
            <ListSection
              separated
              problem={check.state === "failed" ? message : (error ?? undefined)}
              status={check.state === "ok" ? message : undefined}
              footer={edit === "models" ? undefined : gt`Chats running on this account will stop.`}
            >
              <ListActionRow
                icon="checkmark"
                label={
                  edit === "models"
                    ? gt`Find models`
                    : edit === "key" || hasKey || apiKey.trim() !== ""
                      ? gt`Check key`
                      : gt`Check connection`
                }
                loading={check.state === "checking"}
                disabled={!canCheck}
                onPress={() => void runCheck()}
              />
            </ListSection>
            {edit === "models" || (addressChanged && check.state === "ok") ? (
              <ApiModelSections
                found={check.state === "ok" ? check.models : []}
                chosen={models}
                disabled={saving}
                usesSmallestContext={
                  provider !== undefined && accountUsesSmallestContextWindow(provider, harness)
                }
                problem={problems.models}
                onChange={(next) => setChoice((current) => ({ ...current, models: next }))}
              />
            ) : null}
          </>
        )}
      </SheetFormScrollView>
    </Sheet>
  );
}
