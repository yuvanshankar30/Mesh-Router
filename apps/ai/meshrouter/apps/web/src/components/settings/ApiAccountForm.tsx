import {
  type ApiAccountCheck,
  type ApiAccountDraft,
  apiAccountCheckInput,
  apiAccountCheckMessage,
  apiAccountProblems,
  apiProgramMissingText,
  apiProgramName,
  newApiAccountId,
  newApiAccountInstance,
  suggestedApiAccountName,
  withFoundModels,
} from "@t3tools/client-runtime/api-accounts";
import { useAtomValue } from "@effect/atom-react";
import { missingApiProgramNote } from "@t3tools/client-runtime/new-provider";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ApiHarness } from "@t3tools/contracts/apiProvider";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  accountUsesSmallestContextWindow,
  type ApiProviderDefinition,
  getApiProvider,
} from "@t3tools/shared/apiProviders";
import { msg, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useId, useRef, useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { WizardFooter, WizardPanel } from "../ui/wizard";
import { ApiModelPicker } from "./ApiModelPicker";
import { SecretInput } from "./SecretInput";
import { useApiProviderCheck } from "./useApiProviderCheck";

// The catalog's hints are English source text, so their translatable copies live here.
const HINTS: Record<string, string> = {
  vllm: msg("Start it with --enable-auto-tool-choice and a tool call parser."),
  llamacpp: msg("Older versions use port 8080."),
};

export function ApiProviderMark({
  providerId,
  name,
  harness,
  className,
}: {
  readonly providerId: string;
  readonly name: string;
  readonly harness?: string | undefined;
  readonly className?: string;
}) {
  return (
    <ProviderInstanceIcon
      driverKind={ProviderDriverKind.make(harness ?? "claudeAgent")}
      displayName={name}
      apiProviderId={providerId}
      iconClassName={className ?? "size-5"}
    />
  );
}

export function Field({
  label,
  htmlFor,
  children,
}: {
  readonly label: ReactNode;
  readonly htmlFor: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

/** What the last check said. Always mounted, so screen readers hear it change. */
export function CheckStatus({
  id,
  providerId,
  hasKey,
  check,
}: {
  readonly id: string;
  readonly providerId: string;
  /** Whether the check used a key. */
  readonly hasKey: boolean;
  readonly check: ApiAccountCheck;
}) {
  const m = useMessages();
  return (
    <p
      id={id}
      role="status"
      className={
        check.state === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"
      }
    >
      {apiAccountCheckMessage({ providerId, hasKey }, check, m)}
    </p>
  );
}

export function AddressHint({
  provider,
  environmentLabel,
}: {
  readonly provider: ApiProviderDefinition;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const hint = HINTS[provider.id];
  if (provider.group !== "local") return null;
  return (
    <p className="text-xs text-muted-foreground">
      {gt`"localhost" means ${{ computer: environmentLabel }}, the computer that runs this account.`}
      {hint ? ` ${m(hint)}` : null}
    </p>
  );
}

/** Stays focusable while a check runs, so the keyboard keeps its place. */
export function CheckButton({
  checking,
  disabled,
  onCheck,
  children,
  ref,
}: {
  readonly checking: boolean;
  readonly disabled: boolean;
  readonly onCheck: () => void;
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={ref}
      type="button"
      size="sm"
      variant="outline"
      disabled={disabled}
      aria-disabled={checking}
      onClick={checking ? undefined : onCheck}
    >
      {checking ? <Spinner aria-hidden /> : null}
      {children}
    </Button>
  );
}

function HarnessChoice({
  provider,
  value,
  note,
  onChange,
}: {
  readonly provider: ApiProviderDefinition;
  readonly value: ApiHarness;
  /** That the chosen program is not on the computer. */
  readonly note: string | null;
  readonly onChange: (value: ApiHarness) => void;
}) {
  const gt = useGT();
  const both = provider.claudeAgent !== null && provider.codex !== null;
  const title = gt`Run it with`;
  return (
    <div className="grid gap-1.5">
      <span className="text-sm font-medium text-foreground">{title}</span>
      {both ? (
        <RadioGroup
          aria-label={title}
          value={value}
          onValueChange={(next) => onChange(next === "codex" ? "codex" : "claudeAgent")}
          className="grid grid-cols-2"
        >
          {(["claudeAgent", "codex"] as const).map((harness) => (
            <label
              key={harness}
              className="flex cursor-pointer items-center gap-3 rounded-xl border border-border/60 bg-card/40 p-3 text-sm font-medium text-foreground has-data-checked:border-primary has-data-checked:bg-primary/8"
            >
              <Radio value={harness} />
              {apiProgramName(harness)}
            </label>
          ))}
        </RadioGroup>
      ) : (
        <p className="text-sm text-foreground">
          {apiProgramName(value)}
          <span className="ms-2 text-xs text-muted-foreground">
            {gt`${{ program: apiProgramName(value === "codex" ? "claudeAgent" : "codex") }} can't use this provider.`}
          </span>
        </p>
      )}
      {both ? (
        <p className="text-xs text-muted-foreground">{gt`To use both, add this provider twice.`}</p>
      ) : null}
      <p role="status" className="text-xs text-warning-foreground empty:hidden">
        {note}
      </p>
    </div>
  );
}

export type ApiAccountSaveAttempt = (
  instanceId: ProviderInstanceId,
  phase: "started" | "failed",
) => void;

/** The details step of an API account: key, harness, models and name, then "Add account". */
export function AddApiAccountStep({
  environmentId,
  environmentLabel,
  draft,
  onDraftChange,
  onBack,
  onSaveAttempt,
  onAdded,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly draft: ApiAccountDraft;
  readonly onDraftChange: (patch: Partial<ApiAccountDraft>) => void;
  readonly onBack: () => void;
  readonly onSaveAttempt?: ApiAccountSaveAttempt | undefined;
  readonly onAdded: (instanceId: ProviderInstanceId, name: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const settings = useEnvironmentSettings(environmentId);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const { check, reset, start } = useApiProviderCheck(environmentId);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const checkRef = useRef<HTMLButtonElement>(null);
  // Read when a check answers, which can be after more ticks than the closure saw.
  const chosen = useRef(draft.models);

  const provider = getApiProvider(draft.providerId);
  if (!provider) return null;

  const suggestedName = suggestedApiAccountName(draft, settings.providerInstances);
  const name = draft.name ?? suggestedName;
  const problems = apiAccountProblems(draft, check, false, m);
  const canAddAnyway = !problems.canSave && apiAccountProblems(draft, check, true, m).canSave;
  const hasKey = draft.apiKey.trim() !== "";
  const checkable = canManage && problems.address === null && (!provider.keyRequired || hasKey);
  const canCheck = checkable && check.state !== "checking";
  const programNote = missingApiProgramNote(
    { providers: providers ?? [], config, label: environmentLabel },
    draft.harness,
  );

  const runCheck = (checked = draft) =>
    void start(apiAccountCheckInput(checked), {
      found: (found) => {
        const { models, listed } = withFoundModels({ ...checked, models: chosen.current }, found);
        chosen.current = models;
        onDraftChange({ models, listed });
      },
      badKey: () => keyRef.current?.focus(),
    });

  /** An edit to what was checked throws its result away. */
  const edit = (patch: Partial<ApiAccountDraft>) => {
    reset();
    setSaveError(null);
    onDraftChange(patch);
  };

  const save = async (addAnyway: boolean) => {
    if (isSaving || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    if (!apiAccountProblems(draft, check, addAnyway, m).canSave) return;
    setIsSaving(true);
    setSaveError(null);
    const instanceId = newApiAccountId(draft);
    onSaveAttempt?.(instanceId, "started");
    const result = await persist({
      operation: "create",
      instanceId,
      instance: newApiAccountInstance(draft, name),
    });
    setIsSaving(false);
    if (result._tag === "Failure") {
      onSaveAttempt?.(instanceId, "failed");
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`The settings update failed.`;
      setSaveError(message);
      return;
    }
    toastManager.add({
      type: programNote === null ? "success" : "warning",
      title: gt`${{ provider: name.trim() || provider.name }} added`,
      ...(programNote === null ? {} : { description: apiProgramMissingText(draft.harness, m) }),
    });
    onAdded(instanceId, name.trim() || provider.name);
  };

  // Enter checks first, and adds once the check has passed. A browser drops Enter while the
  // submit button is disabled, so the fields that are checked handle it themselves.
  const submit = (event: { readonly preventDefault: () => void }) => {
    event.preventDefault();
    if (problems.canSave) void save(false);
    else if (canCheck && check.state !== "ok") runCheck();
  };
  const submitOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) submit(event);
  };

  const keyLabel = provider.keyRequired ? gt`API key` : gt`API key (optional)`;
  return (
    <>
      <WizardPanel>
        <form id={`${id}-form`} noValidate className="grid min-w-0 gap-4" onSubmit={submit}>
          <div className="flex items-center gap-3">
            <ApiProviderMark providerId={provider.id} name={provider.name} className="size-6" />
            <h3 className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
              {provider.name}
            </h3>
            {provider.keyUrl ? (
              <Button
                size="sm"
                variant="outline"
                render={<a href={provider.keyUrl} target="_blank" rel="noreferrer" />}
              >
                {gt`Get an API key`}
                <ExternalLinkIcon aria-hidden />
              </Button>
            ) : null}
          </div>

          {provider.address === "fixed" ? null : (
            <Field label={gt`Address`} htmlFor={`${id}-address`}>
              <Input
                id={`${id}-address`}
                dir="ltr"
                size="sm"
                type="url"
                inputMode="url"
                spellCheck={false}
                autoCapitalize="off"
                autoFocus={provider.address === "required"}
                placeholder="https://example.com/v1"
                aria-invalid={draft.baseUrl !== "" && problems.address !== null}
                value={draft.baseUrl}
                onChange={(event) => edit({ baseUrl: event.target.value })}
                onKeyDown={submitOnEnter}
              />
              {draft.baseUrl !== "" && problems.address ? (
                <p role="alert" className="text-xs text-destructive">
                  {problems.address}
                </p>
              ) : null}
              <AddressHint provider={provider} environmentLabel={environmentLabel} />
            </Field>
          )}

          <Field label={keyLabel} htmlFor={`${id}-key`}>
            <SecretInput
              ref={keyRef}
              id={`${id}-key`}
              size="sm"
              autoFocus={provider.keyRequired}
              placeholder={provider.keyPlaceholder ?? gt`Paste your API key`}
              aria-invalid={check.state === "failed" && check.reason === "badKey"}
              aria-describedby={`${id}-status`}
              value={draft.apiKey}
              onChange={(event) => edit({ apiKey: event.target.value })}
              onKeyDown={submitOnEnter}
              onBlur={(event) => {
                if (event.relatedTarget === checkRef.current) return;
                if (check.state === "idle" && hasKey && canCheck) runCheck();
              }}
            />
          </Field>

          <HarnessChoice
            provider={provider}
            value={draft.harness}
            note={programNote === null ? null : m(programNote)}
            onChange={(harness) => {
              edit({ harness });
              // The answer was for the other program, and the key is often pasted first.
              if (checkable && (hasKey || check.state !== "idle")) runCheck({ ...draft, harness });
            }}
          />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <CheckButton
              ref={checkRef}
              checking={check.state === "checking"}
              disabled={!checkable}
              onCheck={() => runCheck()}
            >
              {provider.keyRequired || hasKey ? gt`Check key` : gt`Check connection`}
            </CheckButton>
            <CheckStatus
              id={`${id}-status`}
              providerId={provider.id}
              hasKey={hasKey}
              check={check}
            />
          </div>

          <ApiModelPicker
            found={check.state === "ok" ? check.models : []}
            chosen={draft.models}
            onChange={(models) => {
              chosen.current = models;
              onDraftChange({ models });
            }}
            problem={problems.models}
            usesSmallestContext={
              provider !== undefined && accountUsesSmallestContextWindow(provider, draft.harness)
            }
          />

          <Field label={gt({ context: "noun, display name" })`Name`} htmlFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              size="sm"
              placeholder={suggestedName}
              value={name}
              onChange={(event) => onDraftChange({ name: event.target.value })}
            />
          </Field>
        </form>
      </WizardPanel>
      {saveError !== null || !canManage ? (
        <div className="px-6 pt-4">
          {saveError !== null ? (
            <Alert variant="error">
              <AlertDescription>{saveError}</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="info" role="note">
              <AlertDescription>
                {gt`This session can view providers but can't change their settings.`}
              </AlertDescription>
            </Alert>
          )}
        </div>
      ) : null}
      <WizardFooter>
        <Button size="sm" variant="ghost" disabled={isSaving} onClick={onBack}>
          {gt`Back`}
        </Button>
        {canAddAnyway ? (
          <Button size="sm" variant="outline" disabled={isSaving} onClick={() => void save(true)}>
            {gt`Add anyway`}
          </Button>
        ) : null}
        <Button
          type="submit"
          form={`${id}-form`}
          size="sm"
          disabled={isSaving || !canManage || !problems.canSave}
        >
          {isSaving ? (
            <>
              <Spinner aria-hidden />
              {gt`Adding…`}
            </>
          ) : (
            gt`Add account`
          )}
        </Button>
      </WizardFooter>
    </>
  );
}
