import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  type LimitAccount,
  paceOf,
  paceRemainingPercent,
  type ResetCreditChoice,
  resetCountdown,
  usageLimitDisplayPercent,
  withReadableLimits,
} from "@meshrouter/shared/usageLimits";
import { formatDuration, resetCreditChoices } from "@meshrouter/shared/usageLimitsCopy";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT, useMessages } from "gt-react";
import { TicketIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { environmentPresentations } from "../../state/presentation";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  accountLimitSections,
  type AccountLimitSection,
  type AccountLimitWindow,
} from "./accountLimits";
import { PaceIcon, ResetCreditDialog, useResetCredit } from "./UsageLimits";

type LimitPresentations = Parameters<typeof collectLimitAccounts>[0];

/** Every computer's accounts with limits, worked out once for all who show them. */
const limitAccountsAtom = Atom.make((get) =>
  collectLimitAccounts(
    withReadableLimits(get(environmentPresentations.presentationsWithProvidersAtom)),
  ),
);

/** The current minute in milliseconds, so countdowns move without a request. */
export function useLimitClock(): number {
  return Date.parse(`${useNowMinute()}:00Z`);
}

export function useAccountLimitSections() {
  const now = useLimitClock();
  return { now, sections: accountLimitSections(useAtomValue(limitAccountsAtom), now) };
}

/** The words for one window: what is left (or used), and when it comes back. */
export function useLimitWords() {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  return (window: AccountLimitWindow, now: number) => {
    if (window.remaining === null) {
      return {
        value:
          window.kind === "session" ? gt`No 5-hour limit reported` : gt`No weekly limit reported`,
        reset: null,
        percent: null,
      };
    }
    const percent = usageLimitDisplayPercent(window.remaining, showUsed);
    const countdown = window.source ? resetCountdown(window.source, now) : null;
    return {
      value: showUsed ? gt`${{ used: percent }}% used` : gt`${{ remaining: percent }}% left`,
      reset:
        countdown === null
          ? null
          : countdown.kind === "now"
            ? gt`Resets now`
            : countdown.kind === "momentarily"
              ? gt`Resets momentarily`
              : gt`Resets in ${{ duration: formatDuration(countdown.ms, m) }}`,
      percent,
    };
  };
}

export const LIMIT_TEXT_TONE = {
  neutral: "text-foreground",
  warning: "text-warning-foreground",
  error: "text-error-foreground",
} as const;

const LIMIT_BAR_TONE = {
  neutral: "bg-foreground",
  warning: "bg-warning",
  error: "bg-error",
} as const;

/** One window: its name, what is left and the reset on a line, with a bar of its own below. */
export function LimitWindowBlock({
  window,
  now,
  compact = false,
  className,
}: {
  readonly window: AccountLimitWindow;
  readonly now: number;
  /** The smaller bar of pop-ups and side cards. */
  readonly compact?: boolean;
  readonly className?: string | undefined;
}) {
  const words = useLimitWords()(window, now);
  return (
    <span
      data-limit-window={window.kind}
      data-tone={window.tone}
      className={cn("flex min-w-0 flex-col", compact ? "gap-1" : "gap-1.5", className)}
    >
      <span className="flex min-w-0 items-baseline gap-1.5 text-xs leading-4 font-normal">
        {words.percent === null ? (
          <span className="min-w-0 truncate text-muted-foreground">{words.value}</span>
        ) : (
          <>
            <span className="min-w-0 truncate text-muted-foreground">{window.label}</span>
            <span className={cn("shrink-0 font-medium tabular-nums", LIMIT_TEXT_TONE[window.tone])}>
              {words.value}
            </span>
          </>
        )}
        {/* Without room for both, this long text gives way before the name of the window does. */}
        {words.reset ? (
          <span className="ms-auto min-w-0 shrink-[99] truncate ps-1.5 text-muted-foreground tabular-nums">
            {words.reset}
          </span>
        ) : null}
      </span>
      {/* A window that was not reported keeps the bar's room, so rows stay one height. */}
      <span
        aria-hidden
        className={cn(
          "block overflow-hidden rounded-full",
          compact ? "h-1" : "h-1.5",
          words.percent !== null && "bg-foreground/10 forced-colors:outline",
        )}
      >
        {words.percent === null ? null : (
          <span
            data-limit-bar
            className={cn(
              "block h-full rounded-full forced-colors:bg-[Highlight]",
              LIMIT_BAR_TONE[window.tone],
            )}
            style={{ width: `${words.percent}%` }}
          />
        )}
      </span>
    </span>
  );
}

/** The two windows a small place has room for: the 5-hour and weekly ones, else the first two. */
export function mainLimitWindows(windows: ReadonlyArray<AccountLimitWindow>) {
  const allowances = windows.filter((window) => window.kind !== "other");
  return allowances.length > 0 ? allowances : windows.slice(0, 2);
}

/** Accounts under their provider, 80px each, for pop-ups. */
export function AccountLimitCompactList({
  sections,
  now,
}: {
  readonly sections: ReadonlyArray<AccountLimitSection>;
  readonly now: number;
}) {
  return (
    <div className="flex flex-col gap-3">
      {sections.map((section) => (
        <div key={section.driver} className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{section.label}</span>
          {section.accounts.map((row) => (
            <div key={row.key} data-account-row className="flex h-20 flex-col gap-1 py-0.5">
              <span dir="auto" className="truncate text-sm leading-5 font-medium">
                {row.name}
              </span>
              {mainLimitWindows(row.windows).map((window) => (
                <LimitWindowBlock key={window.id} compact window={window} now={now} />
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export interface LimitTableRow {
  readonly key: string;
  readonly name: string;
  /** Null for a quota source, which reports no account. */
  readonly account: LimitAccount | null;
  readonly windows: ReadonlyArray<
    AccountLimitWindow & { readonly description?: string | undefined }
  >;
}

/** One bordered table: name, 5-hour, weekly. Narrow pages stack them. */
export function AccountLimitTable({
  rows,
  now,
  presentations,
}: {
  readonly rows: ReadonlyArray<LimitTableRow>;
  readonly now: number;
  readonly presentations: LimitPresentations;
}) {
  return (
    <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60">
      {rows.map((row) =>
        row.account?.redeem ? (
          <RedeemableRow
            key={row.key}
            row={row}
            redeemAt={row.account.redeem}
            now={now}
            presentations={presentations}
          />
        ) : (
          <LimitRow key={row.key} row={row} now={now} presentations={presentations} redeem={null} />
        ),
      )}
    </div>
  );
}

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under popovers, and the
 * popover closes as the confirm opens.
 */
function RedeemableRow({
  redeemAt,
  ...props
}: Omit<Parameters<typeof LimitRow>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <div>
      <LimitRow {...props} redeem={redeem} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busyKey !== null || redeem.status ? (
        <p role="status" className="px-4 pb-3 text-xs text-muted-foreground">
          {redeem.busyKey !== null ? gt`Using reset credit…` : redeem.status}
        </p>
      ) : null}
    </div>
  );
}

/** The account's windows sit in the 5-hour and weekly columns; further ones wrap under them. */
function column(window: AccountLimitWindow, index: number) {
  const kind = window.source?.kind ?? window.kind;
  return kind === "session" || (kind !== "weekly" && index % 2 === 0)
    ? "@2xl/limits:col-start-2"
    : "@2xl/limits:col-start-3";
}

function LimitRow({
  row,
  now,
  presentations,
  redeem,
}: {
  readonly row: LimitTableRow;
  readonly now: number;
  readonly presentations: LimitPresentations;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const credits = row.account?.limits.resetCredits?.availableCount ?? 0;
  // A provider with neither allowance still fills the first line.
  const bare = row.windows.every((window) => window.kind === "other");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-account-row
            className="grid w-full min-w-0 cursor-pointer grid-cols-1 gap-y-2 px-4 py-3.5 text-start outline-none hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-foreground/[0.03] @2xl/limits:grid-cols-[176px_minmax(0,1fr)_minmax(0,1fr)] @2xl/limits:gap-x-8 @2xl/limits:gap-y-3"
          />
        }
      >
        <span className="flex h-5 min-w-0 items-center gap-2 @2xl/limits:col-start-1 @2xl/limits:h-7">
          <span dir="auto" className="truncate text-sm font-medium text-foreground">
            {row.name}
          </span>
          {credits ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
              <TicketIcon className="size-3" aria-hidden />
              <span aria-hidden>{credits}</span>
              <span className="sr-only">
                {gt`${plural(
                  { count: credits },
                  {
                    one: part`${{ count: credits }} reset credit banked`,
                    other: part`${{ count: credits }} reset credits banked`,
                  },
                )}`}
              </span>
            </span>
          ) : null}
        </span>
        {row.windows.map((window, index) => (
          <LimitWindowBlock
            key={window.id}
            window={window}
            now={now}
            className={column(window, bare ? index : index - 2)}
          />
        ))}
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="start" sideOffset={4}>
        <RowDetails
          row={row}
          now={now}
          presentations={presentations}
          redeem={redeem}
          onRedeem={(choice) => {
            setOpen(false);
            redeem?.confirm(choice);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

/** The model picker's initials for the instance that names this account. */
function pickerInitials(account: LimitAccount, presentations: LimitPresentations) {
  if (!account.namedBy) return undefined;
  const { environmentId, instanceId } = account.namedBy;
  const entries = sortProviderInstanceEntries(
    deriveProviderInstanceEntries(presentations.get(environmentId)?.serverConfig?.providers ?? []),
  );
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  return entry && resolveProviderInstanceInitials(entry, entries);
}

function AccountAvatar({
  account,
  badgeText,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        badgeText={badgeText}
        indicatorBackground="var(--popover)"
        className="size-5"
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? (
    <span
      aria-hidden
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-3xs leading-none font-semibold text-muted-foreground"
    >
      {accountInitials(account.email)}
    </span>
  ) : null;
}

function Detail({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

/** What the row has no room for: the plan, the address, the computers and exact times. */
function RowDetails({
  row,
  now,
  presentations,
  redeem,
  onRedeem,
}: {
  readonly row: LimitTableRow;
  readonly now: number;
  readonly presentations: LimitPresentations;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const { account } = row;
  const where = account?.environments.length
    ? account.environments.map((environment) => environment.label).join(", ")
    : account?.sourceLabel;
  const choices =
    redeem && account?.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          {account ? (
            <AccountAvatar account={account} badgeText={pickerInitials(account, presentations)} />
          ) : null}
          <span dir="auto" className="truncate">
            {row.name}
          </span>
        </span>
        {account?.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      {account && (account.plan || where || account.limits.zeroSpendCap) ? (
        <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
          {account.plan ? (
            <Detail label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Detail>
          ) : null}
          {where ? (
            <Detail
              label={
                account.environments.length > 0
                  ? gt`Signed in`
                  : gt({ context: "signed in through a source" })`Via`
              }
            >
              {where}
            </Detail>
          ) : null}
          {account.limits.zeroSpendCap ? <dd className="text-foreground">{gt`$0 cap`}</dd> : null}
        </dl>
      ) : null}
      {row.windows.map((window) => {
        const source = window.source;
        if (!source) return null;
        const pace = paceOf(source, now);
        const timeLeft = paceRemainingPercent(source, now);
        return (
          <dl key={window.id} className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
            <dt className="flex items-center gap-1.5 font-medium text-foreground">
              {window.label}
              {pace ? <PaceIcon pace={pace} /> : null}
            </dt>
            {window.description ? (
              <dd className="text-muted-foreground">{window.description}</dd>
            ) : null}
            {source.resetsAt ? (
              <Detail label={gt({ context: "when the usage window resets" })`Resets`}>
                {formatUpcomingTimestamp(source.resetsAt, timestampFormat, now, undefined, m)}
              </Detail>
            ) : null}
            {timeLeft !== null ? (
              <Detail label={gt`Even pace`}>
                {showUsed
                  ? gt`${{ elapsed: usageLimitDisplayPercent(timeLeft, true) }}% used by now`
                  : gt`${{ timeLeft }}% left by now`}
              </Detail>
            ) : null}
          </dl>
        );
      })}
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busyKey !== null || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busyKey === choice.key ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
