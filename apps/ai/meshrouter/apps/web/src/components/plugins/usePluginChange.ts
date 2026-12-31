import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { AtomCommandResult } from "@meshrouter/client-runtime/state/runtime";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type {
  InstalledPlugin,
  PluginsChange,
  PluginsChangeResult,
} from "@meshrouter/contracts/plugins";
import type { McpGatewaySignOutInput } from "@meshrouter/contracts/provider";
import type { ServerSettingsPatch } from "@meshrouter/contracts/settings";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { msg, useMessages } from "gt-react";
import { useContext, useEffect, useState } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { pluginsEnvironment } from "../../state/plugins";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

const POLL_MS = 2000;

/** True once `active` has lasted long enough to be worth saying. */
export function useSlow(active: boolean, delayMs = 300): boolean {
  const [slow, setSlow] = useState(false);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- keeps the mark in step with a timer
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setSlow(true), delayMs);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [active, delayMs]);
  return active && slow;
}

/**
 * What the computer has, for a session that may change it. With `poll`, it is asked again while
 * a change runs and the window can be seen, so one started elsewhere shows when it ends.
 */
export function useInstalled(
  environmentId: EnvironmentId,
  canManage: boolean,
  { poll = false }: { readonly poll?: boolean } = {},
) {
  const query = useEnvironmentQuery(
    canManage ? pluginsEnvironment.installed({ environmentId, input: {} }) : null,
  );
  const running = poll && (query.data?.running.length ?? 0) > 0;
  const { refresh } = query;
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- an interval that asks the computer
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, refresh]);

  const refreshLists = useAtomCommand(pluginsEnvironment.refresh, { reportFailure: false });
  const [asking, setAsking] = useState(false);
  const retrying = asking || query.isPending;
  const retry = async () => {
    if (retrying) return;
    setAsking(true);
    // The computer keeps its last answer, a failed one too, so asking again alone brings it back.
    const result = await refreshLists({ environmentId, input: {} });
    if (result._tag === "Failure") refresh();
    setAsking(false);
  };
  return { ...query, retry, retrying };
}

export type Installed = ReturnType<typeof useInstalled>;

const REASONS: Record<string, string> = {
  "not-found": msg("This is not in the library any more."),
  changed: msg("It changed while you were looking."),
  blocked: msg("This is not allowed here."),
  "not-ready": msg("The agent on this computer can't do this yet."),
  offline: msg("The computer couldn't reach it."),
  invalid: msg("That can't be used."),
  failed: msg("That didn't work."),
};

export type ChangeOutcome =
  | { readonly ok: true; readonly result: PluginsChangeResult }
  | {
      readonly ok: false;
      readonly reason: string;
      /** What kind of failure it was, then the computer's own words. */
      readonly title: string;
      readonly message: string;
    };

function failureOf(cause: Cause.Cause<unknown>, m: MessageResolver): ChangeOutcome {
  const error: unknown = Option.getOrUndefined(Cause.findErrorOption(cause));
  const reason =
    typeof error === "object" && error !== null && "reason" in error
      ? String(error.reason)
      : "failed";
  return {
    ok: false,
    reason,
    title: m(REASONS[reason] ?? REASONS.failed!),
    message: formatEnvironmentQueryError(cause, m),
  };
}

export const toastFailure = (title: string, description: string) =>
  toastManager.add({ type: "error", title, description });

/** What a change to one account's plugin is busy under. */
export const accountSubject = ({
  targetId,
  pluginId,
}: Pick<InstalledPlugin, "targetId" | "pluginId">) => `${targetId} ${pluginId}`;

/** Says that it worked, with what came along and anything the computer wants known. */
export function toastChanged(
  results: PluginsChangeResult["results"],
  text: {
    readonly good: string;
    /** The title when there is something to look at. */
    readonly warning: string;
    readonly also: (plugins: string) => string;
  },
) {
  const messages = [...new Set(results.flatMap(({ message }) => message ?? []))];
  const others = [...new Set(results.flatMap(({ also }) => also ?? []))];
  const description = [...messages, ...(others.length > 0 ? [text.also(others.join(", "))] : [])];
  toastManager.add({
    type: messages.length > 0 ? "warning" : "success",
    title: messages.length > 0 ? text.warning : text.good,
    ...(description.length > 0 ? { description: description.join(" ") } : {}),
  });
}

/** Sends changes to the computer and keeps one busy mark per subject. */
export function usePluginChange(environmentId: EnvironmentId) {
  const m = useMessages();
  // Nothing about a change is logged: a `configure` carries keys.
  const change = useAtomCommand(pluginsEnvironment.change, {
    reportFailure: false,
    reportDefect: false,
  });
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const run = async (subject: string, input: PluginsChange): Promise<ChangeOutcome> => {
    setBusy((current) => new Set(current).add(subject));
    const result = await change({ environmentId, input });
    setBusy((current) => {
      const next = new Set(current);
      next.delete(subject);
      return next;
    });
    if (result._tag === "Failure") return failureOf(result.cause, m);
    return { ok: true, result: result.value };
  };
  /** A change to one account: its own refusal counts as a failure, and is said out loud. */
  const apply = async (subject: string, input: PluginsChange): Promise<boolean> => {
    const outcome = await run(subject, input);
    if (!outcome.ok) {
      toastFailure(outcome.title, outcome.message);
      return false;
    }
    const refused = outcome.result.results.find((entry) => !entry.ok);
    if (refused) toastFailure(m(REASONS.failed!), refused.message ?? "");
    const told = outcome.result.results.find((entry) => entry.ok && entry.message !== undefined);
    if (told) toastManager.add({ type: "warning", title: told.message });
    return refused === undefined;
  };
  return { run, apply, isBusy: (subject: string) => busy.has(subject) };
}

/**
 * Settings arrays are replaced whole and the settings stream lags a write, so each switch builds
 * on the last list this window sent until that write settles.
 */
const disabledSkillsWriting = new Map<EnvironmentId, ReadonlyArray<string>>();

/** Writes to the computer's settings: its own MCP servers and the skill switches. */
export function useSettingsChange(environmentId: EnvironmentId) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
    reportDefect: false,
  });
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut, { reportFailure: false });
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const commands = {
    save: (patch: ServerSettingsPatch) => update({ environmentId, input: { patch } }),
    signOut: (input: McpGatewaySignOutInput) => signOut({ environmentId, input }),
  };
  /** Says why when it did not work. */
  const report = (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    toastFailure(m(msg("Setting not saved")), formatEnvironmentQueryError(result.cause, m));
    return false;
  };
  const setSkill = async (name: string, on: boolean) => {
    const current =
      disabledSkillsWriting.get(environmentId) ??
      registry.get(serverEnvironment.settingsValueAtom(environmentId))?.disabledSkills ??
      [];
    const others = current.filter((skill) => skill !== name);
    const next = on ? others : [...others, name];
    disabledSkillsWriting.set(environmentId, next);
    const result = await commands.save({ disabledSkills: next });
    if (disabledSkillsWriting.get(environmentId) === next) {
      disabledSkillsWriting.delete(environmentId);
    }
    return report(result);
  };
  return {
    settings,
    commands,
    report,
    setSkill,
    hasServer: (name: string) =>
      Object.hasOwn(
        registry.get(serverEnvironment.settingsValueAtom(environmentId))?.mcpServers ?? {},
        name,
      ),
  };
}
