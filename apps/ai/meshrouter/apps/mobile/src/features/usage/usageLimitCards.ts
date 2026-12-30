import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  remainingPercent,
  resetCountdown,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { type UsageTone, usageTone } from "../../lib/usageTone";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: null,
  under: msg("Under pace"),
} as const;

interface UsageMeter {
  readonly id: string;
  readonly kind: LimitPoolWindow["kind"];
  /** Null when the provider's name already says it. */
  readonly label: string | null;
  /** How far the bar is filled: what is left, or what is used when the person chose that. */
  readonly percent: number;
  /** By what is left, whichever of the two is shown. */
  readonly tone: UsageTone;
  /** "62% left" or "38% used". */
  readonly quota: string;
}

export interface UsageWindowBlock extends UsageMeter {
  readonly description: string | undefined;
  readonly reset: string | null;
  readonly pace: string | null;
  readonly spoken: string;
}

export interface UsageAccountWindow extends UsageMeter {
  readonly remaining: number;
  readonly window: ServerProviderUsageWindow;
  readonly restoresPercent: number;
}

export interface UsageAccountRow {
  readonly account: LimitAccount;
  readonly name: string;
  /** Tells accounts with the same name apart, so it is never cut. */
  readonly tag: string | null;
  readonly email: string | undefined;
  /** What the card lists for the account. */
  readonly windows: readonly UsageAccountWindow[];
  /** Every window the account reports, also those the card leaves out, such as Cursor's total. */
  readonly allWindows: readonly UsageAccountWindow[];
  /** The window with the least left, of all of them. */
  readonly lowest: UsageAccountWindow | undefined;
  readonly resetCredits: number;
  readonly spoken: string;
}

export interface UsageLimitCard {
  readonly driver: LimitPool["driver"];
  readonly provider: string;
  readonly resetCredits: number;
  readonly windows: readonly UsageWindowBlock[];
  readonly accounts: readonly UsageAccountRow[];
}

const EMAIL = /^([^\s@]+)@([^\s@]+)$/;

function nameParts(account: LimitAccount) {
  const provider = providerClients.get(account.driver)?.label ?? account.driver;
  const full = account.displayName ?? account.email ?? provider;
  const [, base = full, suffix = null] = /^(.*\S)\s*\(([^()]+)\)$/.exec(full) ?? [];
  const nameEmail = EMAIL.exec(base);
  const email = account.email ?? nameEmail?.[0];
  return {
    name: nameEmail?.[1] ?? base,
    suffix,
    email,
    domain: (nameEmail ?? EMAIL.exec(email ?? ""))?.[2]?.split(".")[0] ?? null,
  };
}

/** Short names for one provider's accounts. The full address stays on the account page. */
export function shortAccountNames(accounts: readonly LimitAccount[]) {
  const named = accounts.map(nameParts);
  return named.map(({ name, suffix, email, domain }) => {
    const shared =
      named.filter((other) => other.name.toLowerCase() === name.toLowerCase()).length > 1;
    return {
      name,
      tag: [suffix, shared ? domain : null].filter(Boolean).join(" · ") || null,
      email,
    };
  });
}

export function quotaLabel(remaining: number, showUsed: boolean, resolve: MessageResolver) {
  return showUsed
    ? resolve(msg`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`)
    : resolve(msg`${{ remaining }}% left`);
}

export function resetCreditsLabel(count: number, resolve: MessageResolver) {
  return resolve(
    msg`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`,
  );
}

/** A duration of a minute or more in whole words, because VoiceOver reads "2d 4h" as letters. */
export function spokenDuration(ms: number, resolve: MessageResolver): string {
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  const dayText = () =>
    resolve(
      msg`${plural({ days }, { one: part`${{ days }} day`, other: part`${{ days }} days` })}`,
    );
  const hourText = () =>
    resolve(
      msg`${plural({ hours }, { one: part`${{ hours }} hour`, other: part`${{ hours }} hours` })}`,
    );
  const minuteText = () =>
    resolve(
      msg`${plural({ minutes }, { one: part`${{ minutes }} minute`, other: part`${{ minutes }} minutes` })}`,
    );
  const parts =
    days > 0
      ? [dayText(), hours > 0 ? hourText() : null]
      : [hours > 0 ? hourText() : null, minutes > 0 ? minuteText() : null];
  return parts.filter(Boolean).join(" ");
}

type DurationFormat = (ms: number, resolve: MessageResolver) => string;

/** When one account's window starts again. */
export function resetLabel(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: MessageResolver,
  format: DurationFormat = formatDuration,
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") return resolve(msg({ context: "usage limit" })`Resets now`);
  if (countdown.kind === "momentarily") return resolve(msg("Resets momentarily"));
  return resolve(msg`Resets in ${{ duration: format(countdown.ms, resolve) }}`);
}

/** The next time several accounts together get something back. */
function refillLabels(pool: LimitPoolWindow, now: number, resolve: MessageResolver) {
  const next = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  if (!next) return null;
  const percent = next.restoresPercent;
  const ms = next.at - now;
  if (ms < MINUTE) {
    const text = resolve(msg`${{ percent }}% back in less than a minute`);
    return { text, spoken: text };
  }
  return {
    text: resolve(msg`${{ percent }}% back in ${{ duration: formatDuration(ms, resolve) }}`),
    spoken: resolve(msg`${{ percent }}% more in ${{ duration: spokenDuration(ms, resolve) }}`),
  };
}

function resetTexts(pool: LimitPoolWindow, now: number, resolve: MessageResolver) {
  const [first, ...others] = pool.members;
  if (pool.remainingPercent === 100 || !first) return null;
  if (others.length > 0) return refillLabels(pool, now, resolve);
  const text = resetLabel(first.window, now, resolve);
  return text === null
    ? null
    : { text, spoken: resetLabel(first.window, now, resolve, spokenDuration) };
}

const spokenList = (parts: readonly (string | null | undefined)[]) =>
  parts.filter(Boolean).join(", ");

export function usageLimitCard(
  pool: LimitPool,
  options: {
    readonly now: number;
    readonly showUsed: boolean;
    readonly resolve: MessageResolver;
  },
): UsageLimitCard {
  const { now, showUsed, resolve } = options;
  const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
  const detailsOf = (window: LimitPoolWindow) =>
    pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
  const meter = (window: LimitPoolWindow, remaining: number): UsageMeter => {
    const details = detailsOf(window);
    return {
      id: window.id,
      kind: window.kind,
      label: details ? details.label : window.label,
      percent: usageLimitDisplayPercent(remaining, showUsed),
      tone: usageTone(remaining),
      quota: quotaLabel(remaining, showUsed, resolve),
    };
  };
  const displayed = displayLimitWindows(pool);
  const windowsOf = (account: LimitAccount, windows: readonly LimitPoolWindow[]) =>
    windows.flatMap((window): UsageAccountWindow[] => {
      const member = window.members.find((candidate) => candidate.account.key === account.key);
      if (!member) return [];
      const remaining = remainingPercent(member.window);
      return [
        {
          ...meter(window, remaining),
          remaining,
          window: member.window,
          restoresPercent:
            window.resets.find((reset) => reset.member === member)?.restoresPercent ?? 0,
        },
      ];
    });
  const names = shortAccountNames(pool.accounts);
  const accounts = pool.accounts.map((account, index): UsageAccountRow => {
    const shown = windowsOf(account, displayed);
    const allWindows = [
      ...shown,
      ...windowsOf(
        account,
        pool.windows.filter((window) => !displayed.includes(window)),
      ),
    ];
    // An account may report only a total that the card hides for the others.
    const windows = shown.length > 0 ? shown : allWindows;
    const { name, tag, email } = names[index]!;
    const resetCredits = account.limits.resetCredits?.availableCount ?? 0;
    return {
      account,
      name,
      tag,
      email,
      windows,
      allWindows,
      lowest: allWindows.reduce<UsageAccountWindow | undefined>(
        (lowest, window) => (lowest && lowest.remaining <= window.remaining ? lowest : window),
        undefined,
      ),
      resetCredits,
      spoken: spokenList([
        name,
        tag,
        ...windows.map(({ label, quota }) => (label ? `${label} ${quota}` : quota)),
        resetCredits > 0 ? resetCreditsLabel(resetCredits, resolve) : null,
      ]),
    };
  });
  const single = accounts.length === 1 ? accounts[0] : undefined;
  const spokenHead = [
    provider,
    ...(single
      ? [
          single.name === provider ? null : single.name,
          single.tag,
          single.resetCredits > 0 ? resetCreditsLabel(single.resetCredits, resolve) : null,
        ]
      : []),
  ];
  return {
    driver: pool.driver,
    provider,
    resetCredits: accounts.reduce((sum, account) => sum + account.resetCredits, 0),
    accounts,
    windows: displayed.map((window) => {
      const shown = meter(window, window.remainingPercent);
      const description = detailsOf(window)?.description;
      const reset = resetTexts(window, now, resolve);
      const paceLabel = window.pace && PACE_LABEL[window.pace];
      const pace = paceLabel && resolve(paceLabel);
      return {
        ...shown,
        description,
        reset: reset?.text ?? null,
        pace,
        spoken: spokenList([
          ...spokenHead,
          shown.label,
          description,
          shown.quota,
          reset?.spoken,
          pace,
        ]),
      };
    }),
  };
}
