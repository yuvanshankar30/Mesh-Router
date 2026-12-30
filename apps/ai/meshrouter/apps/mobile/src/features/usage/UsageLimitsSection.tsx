import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { environmentIdsKey, resetCreditFailureText } from "@t3tools/client-runtime/state/usage";
import * as Dialog from "../../components/ui/Dialog";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ProviderConsumeResetCreditOutcome,
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type ResetCreditChoice,
  paceOf,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { limitsNotice, resetCreditChoices } from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, use, useContext, useRef, useState } from "react";
import * as Atom from "effect/reactivity/Atom";
import { Pressable, useWindowDimensions, View } from "react-native";
import { lineLimit } from "../../lib/lineLimit";
import { usageTone } from "../../lib/usageTone";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import {
  limitsAutoRefreshSetAtom,
  limitsRefreshFailuresAtom,
  refreshEnvironmentLimits,
} from "./usageLimitsRefresh";
import { UsageBar } from "./UsageBar";
import { PACE_LABEL, quotaLabel, resetLabel } from "./usageLimitCards";

type Driver = ServerProvider["driver"];

function WindowRow(props: { readonly window: ServerProviderUsageWindow; readonly now: number }) {
  const { window, now } = props;
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const m = useMessages();
  const remaining = remainingPercent(window);
  const pace = paceOf(window, now);
  const paceLabel = pace && PACE_LABEL[pace];
  const reset = remaining === 100 ? null : resetLabel(window, now, m);
  return (
    <View className="gap-1.5">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
        <Text className="text-sm text-foreground">{window.label}</Text>
        <Text className="text-sm tabular-nums text-foreground">
          {quotaLabel(remaining, showUsed, m)}
        </Text>
      </View>
      <UsageBar
        percent={usageLimitDisplayPercent(remaining, showUsed)}
        tone={usageTone(remaining)}
      />
      {reset || paceLabel ? (
        <View className="flex-row flex-wrap justify-between gap-x-3">
          <Text className="shrink text-xs tabular-nums text-foreground-muted">{reset}</Text>
          {paceLabel ? <Text className="text-xs text-foreground-muted">{m(paceLabel)}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Opens a provider's own usage page. */
export function ManageUsageLink({ url }: { readonly url: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      className="min-h-[44px] flex-row items-center gap-1.5 self-start active:opacity-60"
      onPress={() => void tryOpenExternalUrl(url)}
    >
      <Text className="text-sm font-t3-medium text-foreground">
        <T>Manage usage</T>
      </Text>
      <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

function AccountInstanceLabel({ value }: { readonly value: string }) {
  const [revealed, setRevealed] = useState(false);
  const { fontScale } = useWindowDimensions();
  const gt = useGT();
  if (!value.includes("@")) {
    return (
      <Text
        className="shrink text-xs text-foreground-tertiary"
        numberOfLines={lineLimit(1, fontScale)}
      >
        · {value}
      </Text>
    );
  }
  return (
    <Pressable
      className="shrink active:opacity-60"
      accessibilityRole="button"
      accessibilityLabel={revealed ? gt`Hide account label` : gt`Reveal account label`}
      hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}
      onPress={() => setRevealed((current) => !current)}
    >
      <Text className="text-xs text-foreground-tertiary" numberOfLines={lineLimit(1, fontScale)}>
        · {revealed ? value : "••••••@••••••"}
      </Text>
    </Pressable>
  );
}

export function AccountLimits(props: {
  readonly driver: Driver;
  readonly label: string;
  readonly instanceLabel: string;
  readonly detail: string | undefined;
  readonly limits: ServerProvider["usageLimits"];
  readonly now: number;
  readonly trailing?: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { limits, now } = props;
  const m = useMessages();
  if (!limits) return null;
  const notice = limitsNotice(limits, m);
  const externalUsage = limits.externalUsage;
  return (
    <View className="gap-3 px-4 py-3">
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider={props.driver} size={16} />
        <View className="min-w-0 flex-1 flex-row items-baseline gap-2">
          <Text className="text-base font-t3-medium text-foreground">{props.label}</Text>
          {props.instanceLabel !== props.label ? (
            <AccountInstanceLabel key={props.instanceLabel} value={props.instanceLabel} />
          ) : null}
          {props.detail ? (
            <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
              · {props.detail}
            </Text>
          ) : null}
        </View>
        {props.trailing}
      </View>
      {notice ? (
        <Text className="text-sm text-foreground-muted">{notice}</Text>
      ) : (
        <View className="gap-3">
          {limits.windows.map((window) => (
            <WindowRow key={window.id} window={window} now={now} />
          ))}
        </View>
      )}
      {externalUsage ? <ManageUsageLink url={externalUsage.url} /> : null}
      {props.footer}
    </View>
  );
}

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: msg("Reset applied. Your windows have cleared."),
  nothingToReset: msg("Nothing to reset right now."),
  noCredit: msg("No reset credit left."),
  alreadyRedeemed: msg("That credit was already redeemed."),
};

export function ResetCredits(props: {
  readonly environmentId: EnvironmentId;
  readonly input: ProviderConsumeResetCreditInput;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
  readonly dense?: boolean;
}) {
  const { environmentId, input, credits, now, dense = false } = props;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, {
    reportFailure: false,
  });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const gt = useGT();
  const m = useMessages();
  if (dense && credits.availableCount === 0 && status === null) return null;

  const redeem = async (choice: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setBusyKey(choice.key);
    setStatus(null);
    const result = await consume({ environmentId, input: choice.input });
    setBusyKey(null);
    if (result._tag === "Success") {
      setStatus(result.value.warning ?? m(OUTCOME_TEXT[result.value.outcome]));
      return;
    }
    setStatus(resetCreditFailureText(result, m));
  };

  const confirm = (choice: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    Dialog.alert(m(msg("Use a reset credit?")), choice.confirmDescription, [
      { text: m(msg("Cancel")), style: "cancel" },
      { text: m(msg("Use credit")), onPress: () => void redeem(choice) },
    ]);
  };

  return (
    <View className="gap-1">
      {resetCreditChoices(credits, input, now, false, m).map((choice) => (
        <View key={choice.key} className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
          <Text className="text-xs tabular-nums text-foreground-tertiary">{choice.summary}</Text>
          {choice.availableCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busyKey !== null || !canManageProviders }}
              disabled={busyKey !== null || !canManageProviders}
              hitSlop={dense ? 10 : undefined}
              onPress={() => confirm(choice)}
              className={
                dense
                  ? "rounded-full bg-subtle-strong px-2.5 py-1 disabled:opacity-[0.45]"
                  : "min-h-[44px] justify-center rounded-full bg-subtle-strong px-3 py-1.5 disabled:opacity-[0.45]"
              }
            >
              <Text
                className={
                  dense
                    ? "text-xs font-t3-medium text-foreground"
                    : "text-sm font-t3-medium text-foreground"
                }
              >
                {busyKey === choice.key
                  ? gt({ context: "reset credit is being used" })`Using…`
                  : choice.actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {!canManageProviders ? (
        <Text className="text-xs text-foreground-tertiary">
          <T>This connection cannot manage provider accounts.</T>
        </Text>
      ) : null}
      {status ? <Text className="text-sm text-foreground">{status}</Text> : null}
    </View>
  );
}

const IDLE_ATOM = Atom.make(undefined);

export function useRefreshLimits(
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
  active = false,
) {
  const registry = useContext(RegistryContext);
  // A retained Usage tab stays mounted while another tab is shown; it holds still until shown.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsAtom,
    tabActive,
  );
  const now = useNowMinuteMs(tabActive);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const selected = [...presentations].filter(
    ([environmentId]) =>
      selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId),
  );
  const connectedIds = selected
    .filter(([, presentation]) => presentation.connection.phase === "connected")
    .map(([environmentId]) => environmentId);
  const connectedKey = environmentIdsKey(connectedIds);
  useAtomMount(
    active && tabActive && connectedKey !== "" ? limitsAutoRefreshSetAtom(connectedKey) : IDLE_ATOM,
  );
  const failedIds = new Set(
    useAtomValue(limitsRefreshFailuresAtom(environmentIdsKey(selected.map(([id]) => id)))),
  );
  const failedLabels = selected
    .filter(([environmentId]) => failedIds.has(environmentId))
    .map(([, presentation]) => presentation.entry.target.label);

  const refresh = () =>
    Promise.all(
      connectedIds.map((environmentId) => refreshEnvironmentLimits(registry, environmentId)),
    );
  // Android RefreshControl needs a true-to-false cycle to stop, even with nothing to probe.
  const refreshManually = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    await refresh().finally(() => {
      refreshingRef.current = false;
      setRefreshing(false);
    });
  };
  return {
    now,
    refreshing,
    failedLabels,
    refresh: refreshManually,
  };
}
