import { useAtomValue } from "@effect/atom-react";
import {
  draftProblem,
  draftProblemCopy,
  initialDraft,
  newVariableDraft,
  saveServerDraft,
  STARTUP_HINT,
  STARTUP_LABEL,
  takenServerNames,
  type McpServerDraft,
  type McpServerDraftProblem,
  type McpServerFormMode,
  type McpVariableDraft,
} from "@meshrouter/client-runtime/mcp-server-form";
import { canSetMcpStartup } from "@meshrouter/client-runtime/tools-settings";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { isManagedSettingPath } from "@meshrouter/contracts/managedPolicy";
import type { PluginMcpServer } from "@meshrouter/contracts/plugins";
import { getMessages, T, useGT, useMessages } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMcpSignInDialog } from "../chat/McpSignInDialog";
import { ArgumentRows } from "../settings/ArgumentRows";
import { SecretInput } from "../settings/SecretInput";
import { Button, InlineButton } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useSettingsChange } from "./usePluginChange";

/** Where a server from the registry comes from, shown before it is added. */
export interface McpServerSource {
  readonly source: string | undefined;
  readonly publisher: string | undefined;
}

/** Signs MeshRouter in to one of the computer's own MCP servers. */
export function McpServerSignIn({
  environmentId,
  server,
}: {
  readonly environmentId: EnvironmentId;
  readonly server: string;
}) {
  const gt = useGT();
  const start = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, { reportFailure: false });
  const complete = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    reportFailure: false,
  });
  const { begin, dialog } = useMcpSignInDialog({
    server,
    start: async () => {
      const result = await start({ environmentId, input: { server } });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, await getMessages()) }
        : { ok: true, value: result.value.authorizationUrl };
    },
    complete: async (callbackUrl) => {
      const result = await complete({ environmentId, input: { server, callbackUrl } });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, await getMessages()) }
        : { ok: true, value: result.value };
    },
  });
  return (
    <>
      <Button
        size="compact"
        variant="outline"
        className="pointer-coarse:h-11"
        aria-label={gt`Sign in to ${{ server }}`}
        onClick={() => void begin()}
      >
        <T>Sign in</T>
      </Button>
      {dialog}
    </>
  );
}

function Field({
  label,
  hint,
  problem,
  children,
}: {
  readonly label: string;
  readonly hint?: string | undefined;
  readonly problem?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        {label}
        {children}
      </label>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {problem ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Adds or edits one of the computer's own MCP servers, which every agent on it gets. The rules of
 * what may be saved are the ones the phone uses.
 */
export function McpServerDialog({
  environmentId,
  environmentLabel,
  mode,
  kind,
  inputs,
  from,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly mode: McpServerFormMode;
  /** How a new server starts out. */
  readonly kind?: McpServerDraft["kind"] | undefined;
  /** What the registry's publisher says about each variable or header. */
  readonly inputs?: PluginMcpServer["inputs"] | undefined;
  /** Set for a server from the registry. */
  readonly from?: McpServerSource | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const { settings, commands, hasServer } = useSettingsChange(environmentId);
  const policy = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.managedPolicy;
  const [draft, setDraft] = useState<McpServerDraft>(() => {
    const initial = initialDraft(mode, settings);
    return kind === undefined ? initial : { ...initial, kind };
  });
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const taken = takenServerNames(mode, Object.keys(settings?.mcpServers ?? {}));
  const problem = attempted ? draftProblem(draft, taken) : undefined;
  const problemOf = (field: McpServerDraftProblem["field"]) =>
    problem !== undefined && problem.field === field ? m(draftProblemCopy(problem)) : undefined;
  const locked = isManagedSettingPath(policy, `mcpServers.${draft.name.trim()}`);
  const canSetStartup = canSetMcpStartup(policy);
  const http = draft.kind === "http";

  const update = (patch: Partial<McpServerDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const updateOauth = (patch: Partial<McpServerDraft["oauth"]>) =>
    setDraft((current) => ({ ...current, oauth: { ...current.oauth, ...patch } }));
  const updateVariable = (id: number, patch: Partial<McpVariableDraft>) =>
    setDraft((current) => ({
      ...current,
      variables: current.variables.map((variable) =>
        variable.id === id ? { ...variable, ...patch } : variable,
      ),
    }));

  const submit = async () => {
    setAttempted(true);
    setFailure(null);
    if (saving || settings === null || locked || draftProblem(draft, taken) !== undefined) return;
    setSaving(true);
    const { name, result } = await saveServerDraft(mode, draft, {
      ...commands,
      hasServer,
      canSetStartup,
    });
    setSaving(false);
    if (result === null) {
      setFailure(gt`This server was removed meanwhile, so nothing was saved.`);
    } else if (result._tag === "Failure") {
      setFailure(formatEnvironmentQueryError(result.cause, m));
    } else {
      toastManager.add({
        type: "success",
        title: mode.kind === "edit" ? gt`${{ name }} is saved.` : gt`${{ name }} is added.`,
      });
      onClose();
    }
  };

  const noteOf = (name: string) => inputs?.find((input) => input.name === name);
  const clientProblem =
    problemOf("clientId") ??
    problemOf("clientSecret") ??
    problemOf("issuer") ??
    problemOf("tokenEndpoint");

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {mode.kind === "add"
              ? gt`Add an MCP server`
              : mode.kind === "edit"
                ? gt`Edit ${{ server: mode.name }}`
                : gt`Add ${{ server: mode.name }} to MeshRouter`}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid min-w-0 gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {from ? (
              <p className="text-sm text-muted-foreground wrap-anywhere">
                {from.publisher === undefined
                  ? gt`From ${{ source: from.source ?? "registry.modelcontextprotocol.io" }}. Its publisher gives no name.`
                  : gt`From ${{ source: from.source ?? "registry.modelcontextprotocol.io" }}, by ${{ publisher: from.publisher }}.`}
              </p>
            ) : null}
            <Field label={gt`Name`} problem={problemOf("name")}>
              <Input
                value={draft.name}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                onChange={(event) => update({ name: event.target.value })}
              />
            </Field>
            <ToggleGroup
              aria-label={gt`How it is reached`}
              value={[draft.kind]}
              onValueChange={(next) => {
                if (next[0] === "http" || next[0] === "stdio") update({ kind: next[0] });
              }}
            >
              <Toggle value="http">
                <T>Address</T>
              </Toggle>
              <Toggle value="stdio">
                <T>Command</T>
              </Toggle>
            </ToggleGroup>
            {http ? (
              <Field label={gt`Address`} problem={problemOf("url")}>
                <Input
                  font="mono"
                  inputMode="url"
                  value={draft.url}
                  placeholder="https://example.com/mcp"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => update({ url: event.target.value })}
                />
              </Field>
            ) : (
              <>
                <Field label={gt`Command`} problem={problemOf("command")}>
                  <Input
                    font="mono"
                    value={draft.command}
                    placeholder="npx"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => update({ command: event.target.value })}
                  />
                </Field>
                <ArgumentRows rows={draft.args} onChange={(args) => update({ args })}>
                  {({ title, description, addButton, list }) => (
                    <div className="grid min-w-0 gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{title}</span>
                        {addButton}
                      </div>
                      <p className="text-xs text-muted-foreground">{description}</p>
                      {list}
                    </div>
                  )}
                </ArgumentRows>
              </>
            )}
            <div className="grid min-w-0 gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {http ? gt`Headers` : gt`Environment variables`}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => update({ variables: [...draft.variables, newVariableDraft()] })}
                >
                  <PlusIcon />
                  {http ? gt`Add header` : gt`Add variable`}
                </Button>
              </div>
              {draft.variables.map((variable) => {
                const note = noteOf(variable.name);
                const issue =
                  problem?.field === "variable" && problem.id === variable.id
                    ? m(draftProblemCopy(problem))
                    : undefined;
                const Value = variable.sensitive ? SecretInput : Input;
                return (
                  <div key={variable.id} className="grid min-w-0 gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Input
                        className="min-w-32 flex-1"
                        size="sm"
                        font="mono"
                        value={variable.name}
                        aria-label={gt`Name of value`}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) =>
                          updateVariable(variable.id, { name: event.target.value })
                        }
                      />
                      <Value
                        className="min-w-40 flex-[2]"
                        size="sm"
                        font="mono"
                        value={variable.value}
                        aria-label={gt`Value of ${{ name: variable.name }}`}
                        autoComplete="off"
                        spellCheck={false}
                        {...(variable.sensitive
                          ? { configured: variable.savedAs !== undefined }
                          : {})}
                        onChange={(event) =>
                          updateVariable(variable.id, { value: event.target.value })
                        }
                      />
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Switch
                          size="sm"
                          checked={variable.sensitive}
                          onCheckedChange={(sensitive) =>
                            updateVariable(variable.id, { sensitive })
                          }
                        />
                        <T>Keep secret</T>
                      </label>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost-destructive"
                        aria-label={gt`Remove ${{ name: variable.name }}`}
                        onClick={() =>
                          update({
                            variables: draft.variables.filter(({ id }) => id !== variable.id),
                          })
                        }
                      >
                        <XIcon className="size-3.5" />
                      </Button>
                    </div>
                    {note?.description ? (
                      <p dir="auto" className="text-xs text-muted-foreground wrap-anywhere">
                        {note.description}
                      </p>
                    ) : null}
                    {issue ? (
                      <p role="alert" className="text-xs text-destructive-foreground">
                        {issue}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {!http && canSetStartup ? (
              <div className="flex items-start justify-between gap-4">
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium">{m(STARTUP_LABEL)}</span>
                  <span className="text-xs text-muted-foreground">{m(STARTUP_HINT)}</span>
                </span>
                <Switch
                  aria-label={m(STARTUP_LABEL)}
                  checked={draft.eager}
                  onCheckedChange={(eager) => update({ eager })}
                />
              </div>
            ) : null}
            {http ? (
              <Collapsible defaultOpen={draft.oauth.manual}>
                <CollapsibleTrigger render={<InlineButton type="button" />}>
                  <T>Use my own sign-in client</T>
                </CollapsibleTrigger>
                <CollapsiblePanel animate={false}>
                  <div className="grid min-w-0 gap-3 pt-3">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        size="sm"
                        checked={draft.oauth.manual}
                        onCheckedChange={(manual) => updateOauth({ manual })}
                      />
                      <T>Sign in with this client</T>
                    </label>
                    <Field label={gt`Client ID`}>
                      <Input
                        font="mono"
                        value={draft.oauth.clientId}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => updateOauth({ clientId: event.target.value })}
                      />
                    </Field>
                    <Field label={gt`Client secret`}>
                      <SecretInput
                        font="mono"
                        configured={draft.oauth.secretSaved}
                        value={draft.oauth.clientSecret}
                        onChange={(event) => updateOauth({ clientSecret: event.target.value })}
                      />
                    </Field>
                    <Field label={gt`Issuer`}>
                      <Input
                        font="mono"
                        value={draft.oauth.issuer}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => updateOauth({ issuer: event.target.value })}
                      />
                    </Field>
                    <Field label={gt`Token address`}>
                      <Input
                        font="mono"
                        value={draft.oauth.tokenEndpoint}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => updateOauth({ tokenEndpoint: event.target.value })}
                      />
                    </Field>
                  </div>
                </CollapsiblePanel>
              </Collapsible>
            ) : null}
            {clientProblem ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {clientProblem}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              <T>Every agent on this computer gets it.</T>
            </p>
            {http ? null : (
              <p className="text-sm">
                {gt`This starts a program on ${{ computer: environmentLabel }}. It is not checked by MeshRouter.`}
              </p>
            )}
            {locked ? (
              <p className="text-sm text-muted-foreground">
                <T>An administrator decides this server.</T>
              </p>
            ) : null}
            {failure ? (
              <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
                {failure}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={saving || locked || settings === null}>
            {mode.kind === "edit" ? gt`Save` : gt`Add server`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
