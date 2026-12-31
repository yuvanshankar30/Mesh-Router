import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { environmentIdsKey, resetCreditFailureText } from "@meshrouter/client-runtime/state/usage";
import * as Dialog from "../../components/ui/Dialog";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type {
  ProviderConsumeResetCreditOutcome,
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
} from "@meshrouter/contracts/providerUsageLimits";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type { ResetCreditChoice } from "@meshrouter/shared/usageLimits";
import { limitsNotice, resetCreditChoices } from "@meshrouter/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, use, useContext, useRef, useState } from "react";
import * as Atom from "effect/reactivity/Atom";
import { Pressable, View } from "react-native";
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
import { UsageLine } from "./UsageBar";
import { usableWindows, usageLines } from "./usageLimitCards";

type Driver = ServerProvider["driver"];

/** Opens a provider's own usage page. */
export function ManageUsageLink({ url }: { readonly url: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      className="min-h-[44px] flex-row items-center gap-1.5 self-start active:opacity-60"
      onPress={() => void tryOpenExternalUrl(url)}
    >
      <Text className="text-sm font-mesh-medium text-foreground">
        <T>Manage usage</T>
      </Text>
      <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

/** One account as `/usage-limits` shows it: its name first, then a line for each window. */
export function AccountLimits(props: {
  readonly driver: Driver;
  readonly name: string;
  /** Tells accounts with the same name apart. */
  readonly tag: string | null;
  readonly provider: string;
  readonly detail: string | undefined;
  readonly limits: ServerProvider["usageLimits"];
  readonly now: number;
  readonly trailing?: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { limits, now, name, tag } = props;
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const m = useMessages();
  if (!limits) return null;
  const notice = limitsNotice(limits, m);
  const externalUsage = limits.externalUsage;
  const about = [tag, name === props.provider ? null : props.provider, props.detail]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className="gap-3 px-4 py-3">
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider={props.driver} size={16} />
        <View className="min-w-0 flex-1 flex-row flex-wrap items-baseline gap-x-2">
          <Text textRole="rowTitle" className="shrink font-mesh-medium">
            {name}
          </Text>
          {about ? (
            <Text textRole="rowDetail" className="shrink text-foreground-muted">
              {about}
            </Text>
          ) : null}
        </View>
        {props.trailing}
      </View>
      {notice ? (
        <Text textRole="rowDetail" className="text-foreground-muted">
          {notice}
        </Text>
      ) : (
        <View className="gap-[12px]">
          {usageLines(
            usableWindows(props.driver, limits, now).map((window) => ({ window })),
            { driver: props.driver, who: [name, tag], now, showUsed, resolve: m },
          ).map((line) => (
            <View key={line.key} accessible accessibilityLabel={line.spoken}>
              <UsageLine line={line} />
            </View>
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
                    ? "text-xs font-mesh-medium text-foreground"
                    : "text-sm font-mesh-medium text-foreground"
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
  /** Whether to read them now: for a person who opened the limits, or in the background. */
  automatic: "opened" | "timer" | null = null,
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
    automatic !== null && tabActive && connectedKey !== ""
      ? limitsAutoRefreshSetAtom[automatic](connectedKey)
      : IDLE_ATOM,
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
