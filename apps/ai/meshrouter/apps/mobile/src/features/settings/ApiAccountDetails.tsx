import {
  API_PROVIDER_GROUPS,
  apiAccountCheckMessage,
  apiAccountHarnesses,
  apiAccountProblems,
  apiAccountsRunOnPi,
  apiModelRows,
  apiProgramName,
  defaultApiHarness,
  newApiAccountDraft,
  suggestedApiAccountName,
  withFoundModels,
  type ApiAccountCheck,
  type ApiAccountDraft,
} from "@meshrouter/client-runtime/api-accounts";
import { runAtomCommand, squashAtomCommandFailure } from "@meshrouter/client-runtime/state/runtime";
import {
  type ApiHarness,
  ApiProviderCheckError,
  type ApiProviderModel,
  type CheckApiProviderInput,
} from "@meshrouter/contracts/apiProvider";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceConfig } from "@meshrouter/contracts/providerInstance";
import type { ServerConfig } from "@meshrouter/contracts/server";
import {
  accountUsesSmallestContextWindow,
  API_PROVIDERS,
  getApiProvider,
} from "@meshrouter/shared/apiProviders";
import { piInstallCommand } from "@meshrouter/shared/vendorCliInstall";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import { SymbolView } from "../../components/ui/AppSymbol";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListSection } from "../../components/ui/ListSection";
import { ProviderIcon } from "../../components/ProviderIcon";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { MatrixListRow } from "./components/EnvironmentMatrix";

const isCheckError = Schema.is(ApiProviderCheckError);
/** A provider can list thousands of models; search reaches the rest. */
const SHOWN_MODELS = 50;

/** One key check at a time. An edit drops the answer still on its way. */
export function useApiKeyCheck() {
  const gt = useGT();
  const [check, setCheck] = useState<ApiAccountCheck>({ state: "idle" });
  const request = useRef(0);
  const reset = () => {
    request.current += 1;
    setCheck({ state: "idle" });
  };
  /** Resolves the answer, or null once it no longer applies. */
  const run = async (environmentId: EnvironmentId, input: CheckApiProviderInput) => {
    const requestId = (request.current += 1);
    setCheck({ state: "checking", requestId });
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.checkApiProvider,
      { environmentId, input },
      // The input holds the key, so a failure is shown and not logged.
      { reportFailure: false, reportDefect: false },
    );
    if (request.current !== requestId) return null;
    let next: ApiAccountCheck;
    if (result._tag === "Success") {
      next = { state: "ok", models: result.value.models, keyChecked: result.value.keyChecked };
    } else {
      const error = squashAtomCommandFailure(result);
      next = isCheckError(error)
        ? { state: "failed", reason: error.reason, detail: error.detail }
        : // Any reason without a sentence of its own shows this detail.
          { state: "failed", reason: "unknownProvider", detail: gt`Couldn't check the key.` };
    }
    setCheck(next);
    return next;
  };
  return { check, run, reset };
}

/** The API providers of the catalog, under their groups, with one search box. */
export function ApiProviderChoices(props: {
  readonly disabled: boolean;
  readonly onChoose: (providerId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = API_PROVIDERS.filter((provider) =>
    `${provider.name} ${provider.id}`.toLowerCase().includes(search),
  );
  return (
    <>
      <ListSection
        title={gt`API providers`}
        status={matches.length === 0 ? gt`No providers match.` : undefined}
      >
        <ListInputRow
          accessibilityLabel={gt`Search API providers`}
          placeholder={gt`Search API providers`}
          value={query}
          keyboard="verbatim"
          onChangeText={setQuery}
        />
      </ListSection>
      {API_PROVIDER_GROUPS.map((group) => {
        const providers = matches.filter((provider) => provider.group === group.id);
        return providers.length === 0 ? null : (
          <ListSection key={group.id} separated title={m(group.label)}>
            {providers.map((provider) => (
              <MatrixListRow
                key={provider.id}
                leading={<ProviderIcon provider={null} apiProviderId={provider.id} size={22} />}
                title={provider.name}
                chevron
                disabled={props.disabled}
                onPress={() => props.onChoose(provider.id)}
              />
            ))}
          </ListSection>
        );
      })}
    </>
  );
}

/** The chosen models with their default, then every model to tick, and one added by ID. */
export function ApiModelSections(props: {
  readonly found: ReadonlyArray<ApiProviderModel>;
  readonly chosen: ReadonlyArray<ApiProviderModel>;
  readonly disabled: boolean;
  readonly usesSmallestContext: boolean;
  /** Why the choice can't be saved. */
  readonly problem?: string | null;
  readonly onChange: (chosen: ReadonlyArray<ApiProviderModel>) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  const { found, chosen, disabled, onChange } = props;
  const chosenIds = new Set(chosen.map((model) => model.id));
  const [kept, setKept] = useState(chosen);
  const { kept: nextKept, all } = apiModelRows(kept, chosen, found);
  const change = (next: ReadonlyArray<ApiProviderModel>) => {
    setKept(nextKept);
    onChange(next);
  };
  const search = query.trim().toLowerCase();
  const matches = all.filter(
    (model) => model.id.toLowerCase().includes(search) || model.name.toLowerCase().includes(search),
  );
  const add = () => {
    const id = typed.trim();
    if (!id) return;
    if (!chosenIds.has(id)) {
      change([...chosen, all.find((model) => model.id === id) ?? { id, name: id }]);
    }
    setTyped("");
  };
  const contextNote = props.usesSmallestContext
    ? gt`Every model in this account runs with the smallest context size among the models you choose.`
    : null;
  return (
    <>
      {chosen.length === 0 ? null : (
        <ListSection separated title={gt`Chosen models`}>
          {chosen.map((model, index) => (
            <MatrixListRow
              key={model.id}
              title={model.name}
              disabled={disabled}
              {...(index === 0
                ? { value: gt({ context: "the model used unless another is picked" })`Default` }
                : {
                    action: gt`Make default`,
                    onPress: () =>
                      change([model, ...chosen.filter((other) => other.id !== model.id)]),
                  })}
            />
          ))}
        </ListSection>
      )}
      <ListSection
        separated
        title={gt`Models`}
        footer={
          [
            contextNote,
            props.problem,
            matches.length > SHOWN_MODELS ? gt`Search to see more models.` : null,
          ]
            .filter(Boolean)
            .join("\n") || undefined
        }
      >
        <ListInputRow
          accessibilityLabel={gt`Search models`}
          placeholder={gt`Search models`}
          value={query}
          keyboard="verbatim"
          onChangeText={setQuery}
        />
        {matches.slice(0, SHOWN_MODELS).map((model) => {
          const ticked = chosenIds.has(model.id);
          return (
            <MatrixListRow
              key={model.id}
              leading={
                <SymbolView
                  name={ticked ? "checkmark.circle.fill" : "circle"}
                  size={20}
                  tintColorClassName={ticked ? "accent-primary" : "accent-icon-muted"}
                  type="monochrome"
                />
              }
              title={model.name}
              accessibilityLabel={ticked ? gt`${{ model: model.name }}, selected` : model.name}
              disabled={disabled}
              onPress={() =>
                change(
                  ticked ? chosen.filter((other) => other.id !== model.id) : [...chosen, model],
                )
              }
            />
          );
        })}
        <ListInputRow
          accessibilityLabel={gt`Add a model by ID`}
          placeholder={gt`Add a model by ID`}
          value={typed}
          keyboard="verbatim"
          disabled={disabled}
          returnKeyType="done"
          onSubmit={add}
          onChangeText={setTyped}
        />
        <ListActionRow
          icon="plus"
          label={gt`Add model`}
          disabled={disabled || typed.trim() === ""}
          onPress={add}
        />
      </ListSection>
    </>
  );
}

/** The address of a local or custom provider, then the masked key. */
export function ApiKeyFields(props: {
  readonly providerId: string;
  readonly computerName: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly showAddress: boolean;
  readonly addressProblem?: string | undefined;
  readonly addressFooter?: string | undefined;
  readonly keyProblem?: string | undefined;
  readonly disabled: boolean;
  readonly onChangeAddress: (baseUrl: string) => void;
  readonly onChangeKey: (apiKey: string) => void;
  readonly onSubmitKey: () => void;
}) {
  const gt = useGT();
  const provider = getApiProvider(props.providerId);
  const computer = props.computerName;
  const notes = [
    props.addressFooter,
    provider?.group === "local" ? gt`On ${{ computer }}, not on this device.` : undefined,
    provider?.id === "vllm"
      ? gt`Start it with --enable-auto-tool-choice and a tool call parser.`
      : provider?.id === "llamacpp"
        ? gt`Older versions use port 8080.`
        : undefined,
  ].filter((note) => note !== undefined);
  const keyUrl = provider?.keyUrl;
  return (
    <>
      {props.showAddress && provider?.address !== "fixed" ? (
        <ListSection
          problem={props.addressProblem}
          footer={notes.length === 0 ? undefined : notes.join("\n")}
        >
          <ListInputRow
            label={gt`Address`}
            placeholder="https://example.com/v1"
            value={props.baseUrl}
            keyboard="url"
            disabled={props.disabled}
            onChangeText={props.onChangeAddress}
          />
        </ListSection>
      ) : null}
      <ListSection separated problem={props.keyProblem}>
        <ListInputRow
          label={gt`API key`}
          placeholder={
            provider?.keyRequired === false
              ? gt({ context: "a field that may be left empty" })`Optional`
              : (provider?.keyPlaceholder ?? "")
          }
          value={props.apiKey}
          secret
          disabled={props.disabled}
          returnKeyType="done"
          onSubmit={props.onSubmitKey}
          onChangeText={props.onChangeKey}
        />
        {keyUrl ? (
          <ListActionRow
            icon="globe"
            label={gt`Get an API key`}
            onPress={() => void tryOpenExternalUrl(keyUrl, "external-link")}
          />
        ) : null}
      </ListSection>
    </>
  );
}

export interface ApiAccountForm {
  readonly draft: ApiAccountDraft;
  readonly environmentId: EnvironmentId;
  /** Why saving failed. */
  readonly error: string | null;
}

export const newApiAccountForm = (
  providerId: string,
  environmentId: EnvironmentId,
  onPi: boolean,
): ApiAccountForm => ({
  draft: newApiAccountDraft(providerId, onPi),
  environmentId,
  error: null,
});

/** Which program runs an account, on the add form and on the account's own page. */
export function ApiHarnessSection(props: {
  readonly providerId: string;
  readonly harnesses: ReadonlyArray<ApiHarness>;
  readonly value: ApiHarness;
  readonly computerName: string;
  /** False when the computer's server is too old to run an account on Pi. */
  readonly runsOnPi: boolean;
  readonly disabled: boolean;
  /** What is wrong with the choice, such as a program that is not installed. */
  readonly status?: string | undefined;
  /** What follows from the choice. */
  readonly note?: string | undefined;
  readonly onChange: (harness: ApiHarness) => void;
}) {
  const gt = useGT();
  const provider = getApiProvider(props.providerId);
  const { harnesses, value, computerName: computer } = props;
  const notes = [
    ...(["claudeAgent", "codex"] as const)
      .filter((program) => provider?.[program] === null)
      .map((program) => gt`${{ program: apiProgramName(program) }} can't use this provider.`),
    props.runsOnPi ? null : gt`Update MeshRouter on ${{ computer }} to run this account on Pi.`,
    value === "pi" ? gt`Pi has no Plan mode, and runs commands without a sandbox.` : null,
    props.note,
  ].filter(Boolean);
  return (
    <ListSection
      separated
      title={gt`Run it with`}
      status={props.status}
      footer={notes.length === 0 ? undefined : notes.join("\n")}
    >
      {harnesses.map((harness) => (
        <MatrixListRow
          key={harness}
          leading={
            <SymbolView
              name={value === harness ? "checkmark.circle.fill" : "circle"}
              size={20}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
          title={apiProgramName(harness)}
          {...(harness === "pi" && provider?.suggestedHarness === "pi"
            ? { value: gt`Suggested` }
            : {})}
          accessibilityLabel={
            value === harness
              ? gt`${{ program: apiProgramName(harness) }}, selected`
              : apiProgramName(harness)
          }
          disabled={props.disabled}
          {...(harnesses.length > 1
            ? {
                onPress: () => {
                  if (harness !== value) props.onChange(harness);
                },
              }
            : {})}
        />
      ))}
    </ListSection>
  );
}

/** What a phone can say about installing Pi: the command, which is run on the computer. */
export function usePiInstallText() {
  const gt = useGT();
  return (computer: string, config: Pick<ServerConfig, "environment"> | null | undefined) =>
    `${gt`Pi isn't installed on ${{ computer }}. Run this in a terminal there:`}\n${piInstallCommand(config?.environment.platform.os ?? "unknown")}`;
}

/** Everything about one new API account: where, address, key, program, models and name. */
export function ApiAccountDetails(props: {
  readonly form: ApiAccountForm;
  readonly onChange: (update: (form: ApiAccountForm) => ApiAccountForm) => void;
  readonly checker: ReturnType<typeof useApiKeyCheck>;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly config: Pick<ServerConfig, "environment"> | null;
  }>;
  /** That the chosen program is not on the chosen computer. */
  readonly programNote: string | null;
  readonly instances: Readonly<Record<string, ProviderInstanceConfig>> | undefined;
  readonly saving: boolean;
  /** Adds the account although its provider could not be reached. */
  readonly onAddAnyway: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { form, onChange, checker, environments, saving } = props;
  const { draft, environmentId } = form;
  const { check } = checker;
  const provider = getApiProvider(draft.providerId);
  const problems = apiAccountProblems(draft, check, false, m);
  const canAddAnyway = !problems.canSave && apiAccountProblems(draft, check, true, m).canSave;
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const computer = environment?.label ?? gt`this computer`;
  const onPi = apiAccountsRunOnPi(environment?.config);
  const piInstallText = usePiInstallText();
  const edit = (patch: Partial<ApiAccountDraft>) =>
    onChange((current) => ({ ...current, error: null, draft: { ...current.draft, ...patch } }));
  // The answer belongs to what was checked, so changing that drops it.
  const retarget = (patch: Partial<ApiAccountDraft>) => {
    checker.reset();
    onChange((current) => ({
      ...current,
      error: null,
      draft: { ...current.draft, ...patch },
    }));
  };
  const hasKey = draft.apiKey.trim() !== "";
  const checkable =
    !saving && problems.address === null && (provider?.keyRequired !== true || hasKey);
  const canCheck = checkable && check.state !== "checking";
  const runCheck = async (harness: ApiHarness) => {
    if (!checkable) return;
    const answer = await checker.run(environmentId, {
      type: "new",
      providerId: draft.providerId,
      harness,
      apiKey: draft.apiKey.trim(),
      ...(provider?.address !== "fixed" && draft.baseUrl.trim()
        ? { baseUrl: draft.baseUrl.trim() }
        : {}),
    });
    if (answer?.state !== "ok") return;
    onChange((current) => ({ ...current, draft: withFoundModels(current.draft, answer.models) }));
  };
  const harnesses = apiAccountHarnesses(draft.providerId, onPi);
  const message =
    apiAccountCheckMessage({ providerId: draft.providerId, hasKey }, check, m) ?? undefined;
  return (
    <>
      {environments.length < 2 ? null : (
        <ListSection separated title={gt`Add to`}>
          {environments.map((entry) => (
            <MatrixListRow
              key={entry.environmentId}
              leading={
                <SymbolView
                  name={entry.environmentId === environmentId ? "checkmark.circle.fill" : "circle"}
                  size={20}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              }
              title={entry.label}
              accessibilityLabel={
                entry.environmentId === environmentId
                  ? gt`${{ computer: entry.label }}, selected`
                  : entry.label
              }
              disabled={saving}
              onPress={() => {
                checker.reset();
                // An older server there may not know Pi.
                const harness =
                  draft.harness === "pi" && !apiAccountsRunOnPi(entry.config)
                    ? defaultApiHarness(draft.providerId, false)
                    : draft.harness;
                onChange((current) => ({
                  ...current,
                  environmentId: entry.environmentId,
                  draft: { ...current.draft, harness },
                }));
              }}
            />
          ))}
        </ListSection>
      )}
      <ApiKeyFields
        providerId={draft.providerId}
        computerName={computer}
        baseUrl={draft.baseUrl}
        apiKey={draft.apiKey}
        showAddress
        addressProblem={draft.baseUrl ? (problems.address ?? undefined) : undefined}
        keyProblem={check.state === "failed" && check.reason === "badKey" ? message : undefined}
        disabled={saving}
        onChangeAddress={(baseUrl) => retarget({ baseUrl })}
        onChangeKey={(apiKey) => retarget({ apiKey })}
        onSubmitKey={() => {
          if (canCheck) void runCheck(draft.harness);
        }}
      />
      <ApiHarnessSection
        providerId={draft.providerId}
        harnesses={harnesses}
        value={draft.harness}
        computerName={computer}
        runsOnPi={onPi}
        disabled={saving}
        status={
          props.programNote === null
            ? undefined
            : draft.harness === "pi"
              ? piInstallText(computer, environment?.config)
              : props.programNote
        }
        note={harnesses.length > 1 ? gt`To use more than one, add this provider again.` : undefined}
        onChange={(harness) => {
          retarget({ harness });
          // The answer was for the other program, and the key is often pasted first.
          if (hasKey || check.state !== "idle") void runCheck(harness);
        }}
      />
      <ListSection
        separated
        problem={check.state === "failed" && check.reason !== "badKey" ? message : undefined}
        status={check.state === "ok" ? message : undefined}
      >
        <ListActionRow
          icon="checkmark"
          label={provider?.keyRequired === true || hasKey ? gt`Check key` : gt`Check connection`}
          loading={check.state === "checking"}
          disabled={!canCheck}
          onPress={() => void runCheck(draft.harness)}
        />
        {canAddAnyway ? (
          <ListActionRow
            icon="plus"
            label={gt`Add anyway`}
            loading={saving}
            onPress={props.onAddAnyway}
          />
        ) : null}
      </ListSection>
      <ApiModelSections
        found={check.state === "ok" ? check.models : []}
        chosen={draft.models}
        disabled={saving}
        usesSmallestContext={
          provider !== undefined && accountUsesSmallestContextWindow(provider, draft.harness)
        }
        problem={problems.models}
        onChange={(models) => edit({ models })}
      />
      <ListSection problem={form.error ?? undefined}>
        <ListInputRow
          label={gt`Name`}
          accessibilityLabel={gt`Display name`}
          value={draft.name ?? suggestedApiAccountName(draft, props.instances)}
          keyboard="verbatim"
          disabled={saving}
          onChangeText={(name) => edit({ name })}
        />
      </ListSection>
    </>
  );
}
