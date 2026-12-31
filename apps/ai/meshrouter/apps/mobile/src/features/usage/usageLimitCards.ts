import { providerClients } from "@meshrouter/client-runtime/provider-clients";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@meshrouter/contracts/providerUsageLimits";
import {
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  remainingPercent,
  resetCountdown,
  usageLimitDisplayPercent,
} from "@meshrouter/shared/usageLimits";
import { cursorUsageWindowDetails, formatDuration } from "@meshrouter/shared/usageLimitsCopy";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { type UsageTone, usageTone } from "../../lib/usageTone";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** One window of one account, or the note that the account reports no such window. */
export interface UsageLimitLine {
  readonly key: string;
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  /** Null when the provider's name already says it. */
  readonly label: string | null;
  readonly description: string | undefined;
  /** Null for a window the account does not report; it has no bar. */
  readonly window: ServerProviderUsageWindow | null;
  /** How far the bar is filled: what is left, or what is used when the person chose that. */
  readonly percent: number;
  /** By what is left, whichever of the two is shown. */
  readonly tone: UsageTone;
  /** "62% left" or "38% used", or that no limit is reported. */
  readonly quota: string;
  readonly reset: string | null;
  /** What VoiceOver reads for the line, with whose it is. */
  readonly spoken: string;
}

export interface UsageAccountBlock {
  readonly key: string;
  readonly name: string;
  /** Tells accounts with the same name apart, so it is never cut. */
  readonly tag: string | null;
  readonly lines: readonly UsageLimitLine[];
  readonly resetCredits: number;
  readonly spoken: string;
}

export interface UsageAccountRow extends UsageAccountBlock {
  readonly account: LimitAccount;
  readonly email: string | undefined;
  /** Every window the account reports, also those the list leaves out, such as Cursor's total. */
  readonly allLines: readonly UsageLimitLine[];
}

export interface UsageLimitCard {
  readonly driver: LimitPool["driver"];
  readonly provider: string;
  readonly accounts: readonly UsageAccountRow[];
}

const EMAIL = /^([^\s@]+)@([^\s@]+)$/;

type NamedAccount = Pick<LimitAccount, "driver" | "email"> & {
  readonly key?: string | undefined;
  readonly displayName?: string | null | undefined;
};

function nameParts(account: NamedAccount) {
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
export function shortAccountNames(accounts: readonly NamedAccount[]) {
  const named = accounts.map(nameParts);
  const labels = named.map(({ name, suffix, email, domain }) => {
    const shared =
      named.filter((other) => other.name.toLowerCase() === name.toLowerCase()).length > 1;
    return {
      name,
      tag: [suffix, shared ? domain : null].filter(Boolean).join(" · ") || null,
      email,
    };
  });
  // Reserve real tags first. A numbered fallback must not collide with a literal "(1)".
  const identity = (name: string, tag: string | null) => JSON.stringify([name, tag]).toLowerCase();
  const groups = new Map<string, number[]>();
  labels.forEach(({ name, tag }, index) => {
    const id = identity(name, tag);
    const group = groups.get(id) ?? [];
    group.push(index);
    groups.set(id, group);
  });
  const taken = new Set(groups.keys());
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Pool order changes with reset times. Number by stable account identity instead.
    const key = (index: number) => accounts[index]?.key ?? labels[index]?.email ?? "";
    group.sort((a, b) => key(a).localeCompare(key(b)));
    let next = 1;
    for (const index of group) {
      const row = labels[index]!;
      const prefix = row.tag ? row.tag + " · " : "";
      while (taken.has(identity(row.name, prefix + next))) next++;
      row.tag = prefix + next++;
      taken.add(identity(row.name, row.tag));
    }
  }
  return labels;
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
function resetLabel(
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

const spokenList = (parts: readonly (string | null | undefined)[]) =>
  parts.filter(Boolean).join(", ");

/** A limit for some models only, so the account still works past it. */
export const isModelLimit = (window: ServerProviderUsageWindow) =>
  window.modelIds !== undefined || window.id.startsWith("seven_day_");

/**
 * One account's windows as the Limits page and the widget show them: with the week used up,
 * nothing is left of its 5-hour limit either.
 */
export function usableWindows(
  driver: LimitAccount["driver"],
  limits: ServerProviderUsageLimits,
  now: number,
): readonly ServerProviderUsageWindow[] {
  const account: LimitAccount = {
    key: "",
    driver,
    displayName: null,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits,
  };
  const keyOf = (window: ServerProviderUsageWindow) => `${window.kind}:${window.id}`;
  const usable = new Map(
    collectLimitPools([account], now)
      .flatMap((pool) => pool.windows.flatMap((window) => window.members))
      .map(({ window }) => [keyOf(window), window]),
  );
  return limits.windows.map((window) => usable.get(keyOf(window)) ?? window);
}

/** The 5-hour line, the Weekly line, then everything else in the order it came. */
const lineRank = (window: ServerProviderUsageWindow) =>
  isModelLimit(window) ? 2 : window.kind === "session" ? 0 : window.kind === "weekly" ? 1 : 2;

export interface ReportedWindow {
  readonly window: ServerProviderUsageWindow;
  readonly id?: string | undefined;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
}

/**
 * The lines of one account. A Claude or Codex account has a 5-hour and a Weekly line even when it
 * reports only one of them; one that reports only other windows, such as a free plan, does not.
 */
export function usageLines(
  reported: readonly ReportedWindow[],
  options: {
    readonly driver: LimitPool["driver"] | undefined;
    /** Read out before each line: the account's name, and its tag. */
    readonly who: readonly (string | null | undefined)[];
    readonly now: number;
    readonly showUsed: boolean;
    readonly resolve: MessageResolver;
  },
): UsageLimitLine[] {
  const { driver, who, now, showUsed, resolve } = options;
  const ranked = reported.map((entry) => {
    const { window } = entry;
    const id = entry.id ?? window.id;
    const label = entry.label === undefined ? window.label : entry.label;
    const remaining = remainingPercent(window);
    const quota = quotaLabel(remaining, showUsed, resolve);
    const line: UsageLimitLine = {
      key: `${window.kind}:${id}`,
      id,
      kind: window.kind,
      label,
      description: entry.description,
      window,
      percent: usageLimitDisplayPercent(remaining, showUsed),
      tone: usageTone(remaining),
      quota,
      reset: resetLabel(window, now, resolve),
      spoken: spokenList([
        ...who,
        label,
        entry.description,
        quota,
        resetLabel(window, now, resolve, spokenDuration),
      ]),
    };
    return { line, rank: lineRank(window) };
  });
  if (driver === "claudeAgent" || driver === "codex") {
    const has = (rank: number) => ranked.some((entry) => entry.rank === rank);
    if (ranked.length === 0 || has(0) || has(1)) {
      const missing = (rank: number, kind: "session" | "weekly", label: string, quota: string) => {
        if (has(rank)) return;
        ranked.push({
          rank,
          line: {
            key: `missing:${kind}`,
            id: "",
            kind,
            label,
            description: undefined,
            window: null,
            percent: 0,
            tone: "normal",
            quota,
            reset: null,
            spoken: spokenList([...who, quota]),
          },
        });
      };
      missing(
        0,
        "session",
        resolve(msg({ context: "usage limit window" })`5-hour`),
        resolve(msg("No 5-hour limit reported")),
      );
      missing(
        1,
        "weekly",
        resolve(msg({ context: "usage limit window" })`Weekly`),
        resolve(msg("No weekly limit reported")),
      );
    }
  }
  // Antigravity already lists one model family's windows and then the other's.
  if (driver !== "antigravity") ranked.sort((left, right) => left.rank - right.rank);
  return ranked.map((entry) => entry.line);
}

const PROVIDER_RANK: Readonly<Record<string, number>> = { claudeAgent: 0, codex: 1 };

/** Claude, then Codex, then the others by name. */
export function compareProviderCards(
  left: { readonly driver?: string | undefined; readonly label: string },
  right: { readonly driver?: string | undefined; readonly label: string },
) {
  return (
    (PROVIDER_RANK[left.driver ?? ""] ?? 2) - (PROVIDER_RANK[right.driver ?? ""] ?? 2) ||
    left.label.localeCompare(right.label)
  );
}

export function usageLimitCard(
  pool: LimitPool,
  options: {
    readonly now: number;
    readonly showUsed: boolean;
    readonly resolve: MessageResolver;
  },
): UsageLimitCard {
  const { now, showUsed, resolve } = options;
  const displayed = displayLimitWindows(pool);
  const reportedBy = (account: LimitAccount, windows: readonly LimitPoolWindow[]) =>
    windows.flatMap((window): ReportedWindow[] => {
      const member = window.members.find((candidate) => candidate.account.key === account.key);
      if (!member) return [];
      const details =
        pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
      return [
        {
          window: member.window,
          id: window.id,
          label: details ? details.label : member.window.label,
          description: details?.description,
        },
      ];
    });
  const names = shortAccountNames(pool.accounts);
  const accounts = pool.accounts.map((account, index): UsageAccountRow => {
    const { name, tag, email } = names[index]!;
    const resetCredits = account.limits.resetCredits?.availableCount ?? 0;
    const lines = (windows: readonly ReportedWindow[]) =>
      usageLines(windows, { driver: pool.driver, who: [name, tag], now, showUsed, resolve });
    const shown = reportedBy(account, displayed);
    const all = [
      ...shown,
      ...reportedBy(
        account,
        pool.windows.filter((window) => !displayed.includes(window)),
      ),
    ];
    return {
      key: account.key,
      account,
      name,
      tag,
      email,
      // An account may report only a total that the list hides for the others.
      lines: lines(shown.length > 0 ? shown : all),
      allLines: lines(all),
      resetCredits,
      spoken: spokenList([
        name,
        tag,
        resetCredits > 0 ? resetCreditsLabel(resetCredits, resolve) : null,
      ]),
    };
  });
  return {
    driver: pool.driver,
    provider: providerClients.get(pool.driver)?.label ?? pool.driver,
    // By name, never by reset time, so no account moves while the person reads.
    accounts: accounts.sort(
      (left, right) =>
        left.name.localeCompare(right.name) ||
        (left.tag ?? "").localeCompare(right.tag ?? "") ||
        left.key.localeCompare(right.key),
    ),
  };
}
