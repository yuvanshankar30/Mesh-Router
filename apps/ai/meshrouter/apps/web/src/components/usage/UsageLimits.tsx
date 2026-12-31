import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import {
  type ProviderConsumeResetCreditOutcome,
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
} from "@meshrouter/contracts/providerUsageLimits";
import { ServerProvider } from "@meshrouter/contracts/server";
import { UsageProviderKind } from "@meshrouter/contracts/usage";
import { useAtomValue } from "@effect/atom-react";
import { resetCreditFailureText } from "@meshrouter/client-runtime/state/usage";
import type { UsageAccessPrompt } from "@meshrouter/client-runtime/state/usage-access";
import type { LimitPace, ResetCreditChoice } from "@meshrouter/shared/usageLimits";
import { GaugeIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { useLimitClock } from "./AccountLimitViews";
import { UsageAccessQuestion } from "./UsageAccessDialog";
import { useSlow } from "../plugins/usePluginChange";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { resetCreditChoices } from "@meshrouter/shared/usageLimitsCopy";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PACE: Record<LimitPace, { readonly label: string; readonly icon: typeof GaugeIcon }> = {
  ahead: {
    label: msg("Ahead of pace: spending faster than the window elapses"),
    icon: TrendingUpIcon,
  },
  on: { label: msg("On pace with the window"), icon: GaugeIcon },
  under: {
    label: msg("Under pace: headroom left for the rest of the window"),
    icon: TrendingDownIcon,
  },
};

export function PaceIcon({ pace }: { readonly pace: LimitPace }) {
  const Icon = PACE[pace].icon;
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={m(PACE[pace].label)}
          className="inline-flex text-muted-foreground"
        />
      }
      label={m(PACE[pace].label)}
    >
      <Icon className="size-3.5" aria-hidden />
    </SharedTooltipTrigger>
  );
}

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: msg("Reset applied. Your windows have cleared."),
  nothingToReset: msg("Nothing to reset right now."),
  noCredit: msg("No reset credit left."),
  alreadyRedeemed: msg("That credit was already redeemed."),
};

export function useResetCredit(environmentId: EnvironmentId) {
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, { reportFailure: false });
  const m = useMessages();
  // Kept after close so the dialog's text survives its exit animation.
  const [choice, setChoice] = useState<ResetCreditChoice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const redeem = async () => {
    setConfirming(false);
    if (!choice || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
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

  const confirm = (next: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setChoice(next);
    setConfirming(true);
  };

  return {
    canManageProviders,
    choice,
    confirming,
    setConfirming,
    confirm,
    busyKey,
    status,
    redeem,
  };
}

/** Require confirmation because redemption spends credits. Mount outside popovers, which stack above
 * dialogs and unmount on close. */
export function ResetCreditDialog({
  open,
  onOpenChange,
  choice,
  onConfirm,
  disabled = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly choice: ResetCreditChoice | null;
  readonly onConfirm: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Use a reset credit?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>{choice?.confirmDescription}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button disabled={disabled} onClick={onConfirm}>
            <T>Use credit</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function ResetCredits({
  environmentId,
  input,
  credits,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly input: ProviderConsumeResetCreditInput;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
}) {
  const {
    canManageProviders,
    choice,
    confirming,
    setConfirming,
    confirm,
    busyKey,
    status,
    redeem,
  } = useResetCredit(environmentId);
  const gt = useGT();
  const m = useMessages();
  if (credits.availableCount === 0 && status === null) return null;
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      {resetCreditChoices(credits, input, now, false, m).map((choice) => (
        <div key={choice.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular-nums">{choice.summary}</span>
          {choice.availableCount > 0 ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busyKey !== null || !canManageProviders}
              onClick={() => confirm(choice)}
            >
              {busyKey === choice.key ? gt`Using…` : choice.actionLabel}
            </Button>
          ) : null}
        </div>
      ))}
      {status ? <span className="text-foreground">{status}</span> : null}
      <ResetCreditDialog
        open={confirming}
        onOpenChange={setConfirming}
        choice={choice}
        onConfirm={() => void redeem()}
        disabled={!canManageProviders}
      />
    </div>
  );
}

const NO_PRESENTATIONS = new Map<never, never>();

export function UsageLimitsSection({
  selectedEnvironmentIds,
  hiddenProviders,
  accessPrompts,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  /** Agents still waiting for an answer; the question stands below what is already known. */
  readonly accessPrompts: readonly UsageAccessPrompt[];
}) {
  const now = useLimitClock();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const hiddenDrivers = new Set<ServerProvider["driver"]>(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const isVisible = (driver: ServerProvider["driver"]) => !hiddenDrivers.has(driver);
  // The accounts from usage sources come a moment after the settings. Both are drawn at once, so
  // nothing moves down for them. An older server never sends them, so this does not wait for long.
  const partial = [...presentations].some(
    ([id, { serverConfig }]) =>
      (selectedEnvironmentIds === null || selectedEnvironmentIds.has(id)) &&
      serverConfig !== null &&
      serverConfig.usageLimitSources === undefined,
  );
  const partialSlow = useSlow(partial);
  const waiting = partial && !partialSlow;
  const selected = new Map(
    [...presentations].flatMap(([id, presentation]) => {
      if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(id)) return [];
      const config = presentation.serverConfig;
      if (hiddenDrivers.size === 0 || config === null) return [[id, presentation] as const];
      return [
        [
          id,
          {
            ...presentation,
            serverConfig: {
              ...config,
              providers: config.providers.filter((provider) => isVisible(provider.driver)),
              usageLimitSources: config.usageLimitSources?.flatMap((source) => {
                const accounts = source.accounts.filter((account) => isVisible(account.driver));
                return accounts.length === 0 && source.accounts.length > 0
                  ? []
                  : [{ ...source, accounts }];
              }),
            },
          },
        ] as const,
      ];
    }),
  );
  // A computer still sending its settings may have limits, so nothing says there are none.
  const loading = [...selected.keys()].some((id) => {
    const presentation = presentations.get(id);
    return presentation?.serverConfig === null && presentation.connection.phase !== "offline";
  });
  return (
    <div className="flex flex-col gap-6">
      <UsageLimitsPooled
        presentations={waiting ? NO_PRESENTATIONS : selected}
        now={now}
        empty={waiting || loading ? "loading" : accessPrompts.length > 0 ? "hidden" : "message"}
      />
      {/* Below: it comes with a later answer, and nothing already read may move for it. */}
      {accessPrompts.length > 0 ? <UsageAccessQuestion prompts={accessPrompts} compact /> : null}
    </div>
  );
}
