import { normalizeProviderAccentColor } from "@meshrouter/client-runtime/state/provider-instance-display";
import {
  collectLimitAccounts,
  collectLimitPools,
  remainingPercent,
  type LimitAccount,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@meshrouter/shared/usageLimits";
import { type M, mSource, msg, plural, part } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

import { providerColors } from "../features/usage/providerColors";
import { isModelLimit } from "../features/usage/usageLimitCards";
import type { WidgetTheme } from "./widgetTheme";

/**
 * Copy for the widget, which runs without the app's catalogs. `{name}` tokens are filled in by the
 * widget; `moreInApp` is keyed by count.
 */
export interface SubscriptionUsageText {
  refresh: string;
  noSessionLimit: string;
  noWeeklyLimit: string;
  left: string;
  noLimits: string;
  asOf: string;
  /** Absent from a snapshot stored before the widget drew accounts. */
  nextReset?: string;
  tapToConnect: string;
  windowAccessibility: string;
  moreInApp: Record<string, string>;
}

export interface WidgetLimitAccount {
  name: string;
  color?: string;
  /** Absent when this account does not report the window. */
  remaining?: number;
  refill?: number;
  resetsAt?: number;
  reset?: string;
  durationMs?: number;
  /** When these numbers were read. */
  checkedAt?: number;
  /** When these numbers are too old to show. Absent from a snapshot stored by an earlier version. */
  expiresAt?: number;
}

export interface SubscriptionUsageSnapshot {
  theme?: WidgetTheme;
  url?: string;
  text?: SubscriptionUsageText;
  checkedAt: number;
  providers: Array<{
    name: string;
    colors?: { light: string; dark: string };
    detail: string;
    windows: Array<{
      kind?: string;
      /** A limit for some models only, so it is not the account's own 5-hour or weekly one. */
      scoped?: boolean;
      label: string;
      remaining: number;
      reset: string;
      accounts?: WidgetLimitAccount[];
    }>;
    /** When the last of its accounts expires. */
    expiresAt: number;
    totalWindows: number;
  }>;
}

// Snapshots expire after 15 minutes; suspended refresh requires a separate authenticated transport.
const SNAPSHOT_MAX_AGE = 15 * 60_000;
// Longer than the five minutes refreshUsageLimits waits after a refresh has ended, or every second
// one would be skipped.
export const WIDGET_REFRESH_INTERVAL = 5.5 * 60_000;

export function createWidgetRefresher<Id>(refresh: (id: Id) => Promise<unknown>) {
  const attempted = new Map<Id, number>();
  const pending = new Set<Id>();
  const run = async (connected: readonly Id[], now: number) => {
    await Promise.allSettled(
      connected.map(async (id) => {
        if (pending.has(id) || now - (attempted.get(id) ?? -Infinity) < WIDGET_REFRESH_INTERVAL)
          return;
        attempted.set(id, now);
        pending.add(id);
        try {
          await refresh(id);
        } finally {
          pending.delete(id);
        }
      }),
    );
  };
  return Object.assign(run, {
    resetCooldown: () => {
      attempted.clear();
    },
  });
}

// Widget snapshots must not persist account emails.
function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName && !account.displayName.includes("@")) return account.displayName;
  const email = account.email ?? account.displayName;
  if (!email?.includes("@"))
    return resolve(msg({ context: "an unnamed provider account" })`Account`);
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function clockLabel(at: number, from: number) {
  const time = { hour: "numeric", minute: "2-digit" } as const;
  if (new Date(at).toDateString() === new Date(from).toDateString())
    return new Date(at).toLocaleTimeString(undefined, time);
  return new Date(at).toLocaleString(
    undefined,
    at - from < 6 * 86_400_000 ? { weekday: "short", ...time } : { month: "short", day: "numeric" },
  );
}

function widgetAccounts(
  window: LimitPoolWindow,
  expiries: ReadonlyMap<LimitAccount, number>,
  resolve: MessageResolver,
): WidgetLimitAccount[] {
  const bases = window.columns.map((column) => accountName(column.account, resolve));
  // Redacted initials can collide, and the widget keys segments by name.
  const taken = new Set(bases);
  const used = new Set<string>();
  return window.columns.map((column, index) => {
    const base = bases[index] ?? "";
    let name = base;
    if (used.has(name)) {
      let count = 2;
      while (taken.has(`${base}${count}`)) count += 1;
      name = `${base}${count}`;
      taken.add(name);
    }
    used.add(name);
    const color = normalizeProviderAccentColor(column.account.accentColor);
    // expo-widgets cannot convert an explicit undefined into a Kotlin value.
    const account = { name, ...(color && { color }) };
    if (column.window === null) return account;
    const checkedAt = Date.parse(column.account.limits.checkedAt);
    const resetsAt = column.window.resetsAt ? Date.parse(column.window.resetsAt) : NaN;
    // A reset at or before the observation already happened.
    const reset = resetsAt > checkedAt;
    return {
      ...account,
      checkedAt: Number.isFinite(checkedAt) ? checkedAt : 0,
      expiresAt: expiries.get(column.account) ?? 0,
      remaining: remainingPercent(column.window),
      refill: reset ? column.refillPercent : 0,
      ...(reset && {
        resetsAt,
        reset: clockLabel(resetsAt, checkedAt),
      }),
      ...(column.window.windowDurationMins && {
        durationMs: column.window.windowDurationMins * 60_000,
      }),
    };
  });
}

const isScoped = (window: LimitPoolWindow) =>
  window.members.every((member) => isModelLimit(member.window));

// A reset at or before its account's observation already happened, so it cannot expire the numbers.
const isUpcoming = (reset: LimitPoolWindow["resets"][number]) =>
  reset.at > Date.parse(reset.member.account.limits.checkedAt);

const resetTime = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function subscriptionUsageText(
  resolve: MessageResolver,
  maxHiddenWindows: number,
): SubscriptionUsageText {
  return {
    refresh: resolve(msg`Open ${{ app: "MeshRouter" }} to refresh`),
    noSessionLimit: resolve(msg("No 5-hour limit reported")),
    noWeeklyLimit: resolve(msg("No weekly limit reported")),
    left: resolve(msg({ context: "follows a bold percentage, as in 40% left" })`left`),
    noLimits: resolve(msg("No subscription limits available.")),
    asOf: resolve(msg`As of ${{ time: "{time}" }}`),
    nextReset: resolve(msg`Next reset ${{ time: "{time}" }}`),
    tapToConnect: resolve(msg`Tap to connect in ${{ app: "MeshRouter" }}`),
    windowAccessibility: resolve(
      // oxlint-disable-next-line meshrouter/no-untranslated-copy -- placeholders the widget fills in
      msg`${{ provider: "{provider}" }}, ${{ window: "{window}" }}, ${{ remaining: "{remaining}" }} percent remaining. ${{ reset: "{reset}" }}. ${{ detail: "{detail}" }}.`,
    ),
    moreInApp: Object.fromEntries(
      Array.from({ length: maxHiddenWindows }, (_, index) => [
        String(index + 1),
        resolve(
          msg`${plural(
            { count: index + 1 },
            {
              one: part`${{ count: index + 1 }} more in ${{ app: "MeshRouter" }}`,
              other: part`${{ count: index + 1 }} more in ${{ app: "MeshRouter" }}`,
            },
          )}`,
        ),
      ]),
    ),
  };
}

function subscriptionUsageProps(
  accounts: readonly LimitAccount[],
  now: number,
  configuredDrivers: ReadonlySet<string>,
  maxWindowsPerProvider: number,
  resolve: MessageResolver,
): SubscriptionUsageSnapshot {
  const pools = collectLimitPools(accounts, now);
  const checked = accounts
    .filter((account) => account.driver === "codex" || account.driver === "claudeAgent")
    .map((account) => Date.parse(account.limits.checkedAt));
  return {
    checkedAt: checked.length > 0 && checked.every(Number.isFinite) ? Math.min(...checked) : 0,
    providers: (["codex", "claudeAgent"] as const)
      .filter(
        (driver) =>
          configuredDrivers.has(driver) || accounts.some((account) => account.driver === driver),
      )
      .map((driver) => {
        const pool = pools.find((candidate) => candidate.driver === driver);
        const name = driver === "codex" ? "Codex" : "Claude";
        const kind = driver === "codex" ? "codex" : "claude";
        const colors = { light: providerColors("light")[kind], dark: providerColors("dark")[kind] };
        if (!pool)
          return {
            name,
            colors,
            detail: resolve(msg("No limits available")),
            windows: [],
            expiresAt: 0,
            totalWindows: 0,
          };
        // Per account: one that a sleeping computer reported must not hide the others.
        const resets = pool.windows.flatMap((window) => window.resets.filter(isUpcoming));
        const expiries = new Map(
          pool.accounts.map((account) => {
            const expiresAt = Math.min(
              Date.parse(account.limits.checkedAt) + SNAPSHOT_MAX_AGE,
              ...resets.filter((reset) => reset.member.account === account).map(({ at }) => at),
            );
            return [account, Number.isFinite(expiresAt) ? expiresAt : 0];
          }),
        );
        const expiresAt = Math.max(...expiries.values());
        const fresh = expiresAt > now;
        const sortedWindows = [...pool.windows].sort(
          (a, b) => a.remainingPercent - b.remainingPercent,
        );
        const selectedWindows = [
          ...new Set([
            sortedWindows.find((window) => window.kind === "session" && !isScoped(window)),
            sortedWindows.find((window) => window.kind === "weekly" && !isScoped(window)),
            ...sortedWindows,
          ]),
        ]
          .filter((window) => window !== undefined)
          .slice(0, maxWindowsPerProvider)
          .sort((a, b) => a.remainingPercent - b.remainingPercent);
        return {
          name,
          colors,
          detail: fresh
            ? resolve(msg("Subscription remaining"))
            : resolve(msg`Open ${{ app: "MeshRouter" }} to refresh`),
          expiresAt: fresh ? expiresAt : 0,
          totalWindows: fresh ? pool.windows.length : 0,
          windows: fresh
            ? selectedWindows.map((window) => ({
                kind: window.kind,
                ...(isScoped(window) && { scoped: true }),
                label: window.label,
                remaining: Math.round(window.remainingPercent),
                reset: window.resets[0]
                  ? isUpcoming(window.resets[0])
                    ? resolve(msg`Next reset ${{ time: resetTime(window.resets[0].at) }}`)
                    : resolve(msg`Reset ${{ time: resetTime(window.resets[0].at) }}`)
                  : resolve(msg("Reset time unavailable")),
                accounts: widgetAccounts(window, expiries, resolve),
              }))
            : [],
        };
      }),
  };
}

export function buildSubscriptionUsageSnapshot(
  presentations: LimitPresentations,
  url: string,
  maxWindowsPerProvider = 6,
  resolve: MessageResolver = mSource,
): SubscriptionUsageSnapshot {
  const configuredDrivers = new Set(
    [...presentations.values()].flatMap((presentation) =>
      (presentation.serverConfig?.providers ?? [])
        // Servers report default-enabled drivers even when their CLI is missing.
        .filter(
          (provider) =>
            provider.enabled &&
            provider.installed &&
            provider.usageLimits?.unavailable?.reason !== "unsupported",
        )
        .map((provider) => provider.driver),
    ),
  );
  const accounts = collectLimitAccounts(presentations);
  const props = subscriptionUsageProps(
    accounts,
    0,
    configuredDrivers,
    maxWindowsPerProvider,
    resolve,
  );
  return {
    ...props,
    url,
    // The widgets count what they hide: rows across providers on Android, a note row included,
    // and accounts on iOS.
    text: subscriptionUsageText(
      resolve,
      Math.max(
        accounts.length,
        props.providers.reduce((sum, provider) => sum + Math.max(1, provider.totalWindows), 0),
      ),
    ),
  };
}

/** Every moment at which numbers become too old, so that the widget must be drawn again. */
export function subscriptionUsageDeadlines(snapshot: SubscriptionUsageSnapshot): number[] {
  return snapshot.providers.flatMap((provider) => [
    provider.expiresAt,
    ...provider.windows.flatMap((window) =>
      (window.accounts ?? []).flatMap((account) => account.expiresAt ?? []),
    ),
  ]);
}

export function subscriptionUsageTimeline(snapshot: SubscriptionUsageSnapshot, now: number, m: M) {
  const deadlines = [...new Set(subscriptionUsageDeadlines(snapshot))]
    .filter((deadline) => deadline > now)
    .sort((a, b) => a - b);
  return [now, ...deadlines].map((date) => ({
    date: new Date(date),
    props: {
      ...snapshot,
      providers: snapshot.providers.map((provider) =>
        provider.windows.length > 0 && provider.expiresAt <= date
          ? {
              ...provider,
              detail: snapshot.text?.refresh ?? m(msg`Open ${{ app: "MeshRouter" }} to refresh`),
              windows: [],
              totalWindows: 0,
            }
          : provider,
      ),
    },
  }));
}
