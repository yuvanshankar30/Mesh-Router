import { PROVIDER_DISPLAY_NAMES } from "@meshrouter/contracts/model";
import type { ServerProviderUsageWindow } from "@meshrouter/contracts/providerUsageLimits";
import {
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  remainingPercent,
  windowLimitsModel,
} from "@meshrouter/shared/usageLimits";

export type LimitTone = "neutral" | "warning" | "error";

export interface AccountLimitWindow {
  readonly id: string;
  /** `session` and `weekly` are the account's own allowances; everything else is `other`. */
  readonly kind: "session" | "weekly" | "other";
  readonly label: string;
  /** Percent left, or null when the account does not report this window. */
  readonly remaining: number | null;
  readonly resetsAt: string | null;
  readonly tone: LimitTone;
  /** The reported window, for pace and the reset countdown. */
  readonly source: ServerProviderUsageWindow | null;
}

export interface AccountLimitRow {
  readonly key: string;
  readonly name: string;
  readonly email: string | null;
  readonly account: LimitAccount;
  readonly windows: ReadonlyArray<AccountLimitWindow>;
}

export interface AccountLimitSection {
  readonly driver: LimitAccount["driver"];
  readonly label: string;
  readonly accounts: ReadonlyArray<AccountLimitRow>;
}

export function limitTone(remaining: number): LimitTone {
  if (remaining <= 10) return "error";
  return remaining <= 30 ? "warning" : "neutral";
}

const providerName = (driver: LimitAccount["driver"]): string =>
  PROVIDER_DISPLAY_NAMES[driver] ?? driver;

// A whole address stays out of view, so only the part before the "@" ever names an account. A name
// such as "Sam @ Work" is no address and stays as typed.
const localPart = (value: string) =>
  /^[^\s@]+@[^\s@]+$/.test(value) ? value.split("@")[0]! : value;

/** The person's own name for the account, else the part of its email before the "@". */
function accountName(account: LimitAccount): string {
  const own = account.displayName?.trim();
  const provider = providerName(account.driver);
  if (own && own.toLowerCase() !== provider.toLowerCase()) return localPart(own);
  return account.email ? localPart(account.email) : provider;
}

const computerOf = (account: LimitAccount) =>
  account.environments[0]?.label ?? account.sourceLabel ?? undefined;
const domainOf = (account: LimitAccount) => account.email?.split("@")[1];

/** One name per account of a provider: equal names gain the email, the computer or the domain. */
function accountNames(accounts: ReadonlyArray<LimitAccount>): ReadonlyArray<string> {
  const same = (names: ReadonlyArray<string>, name: string) =>
    accounts.filter((_, index) => names[index]!.toLowerCase() === name.toLowerCase());
  const own = accounts.map(accountName);
  const names = accounts.map((account, index) =>
    same(own, own[index]!).length > 1 && account.email ? localPart(account.email) : own[index]!,
  );
  return accounts.map((account, index) => {
    const name = names[index]!;
    const twins = same(names, name);
    if (twins.length < 2) return name;
    const suffix = [computerOf, domainOf]
      .map((of) => ({ value: of(account), others: twins.map(of) }))
      .find(({ value, others }) => value && others.filter((other) => other === value).length === 1);
    return `${name} · ${suffix?.value ?? twins.indexOf(account) + 1}`;
  });
}

function limitWindow(
  source: ServerProviderUsageWindow,
  kind: AccountLimitWindow["kind"],
): AccountLimitWindow {
  const remaining = remainingPercent(source);
  return {
    id: source.id,
    kind,
    label: source.label,
    remaining,
    resetsAt: source.resetsAt ?? null,
    tone: limitTone(remaining),
    source,
  };
}

// The words providers send for these two, so a missing one reads like a reported one.
const ALLOWANCE_NAMES = { session: "5-hour", weekly: "Weekly" } as const;

const unreported = (kind: "session" | "weekly"): AccountLimitWindow => ({
  id: kind,
  kind,
  label: ALLOWANCE_NAMES[kind],
  remaining: null,
  resetsAt: null,
  tone: "neutral",
  source: null,
});

/**
 * One account's windows: its 5-hour and weekly allowances first, then the rest. A quota source
 * has no driver, so nothing is expected of it.
 */
export function limitWindows(
  driver: LimitAccount["driver"] | null,
  reported: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<AccountLimitWindow> {
  const allowance = (kind: "session" | "weekly") =>
    reported.find(
      (window) =>
        window.kind === kind && window.modelIds === undefined && windowLimitsModel(window, null),
    );
  const session = allowance("session");
  const weekly = allowance("weekly");
  // Claude and Codex always have both, so a missing one is said; other providers leave it empty.
  const expected = driver === "claudeAgent" || driver === "codex";
  return [
    ...(session ? [limitWindow(session, "session")] : expected ? [unreported("session")] : []),
    ...(weekly ? [limitWindow(weekly, "weekly")] : expected ? [unreported("weekly")] : []),
    ...reported
      .filter((window) => window !== session && window !== weekly)
      .map((window) => limitWindow(window, "other")),
  ];
}

const PROVIDER_RANK: Partial<Record<string, number>> = { claudeAgent: 0, codex: 1 };

/**
 * Every account with its own windows, grouped by provider. Accounts are ordered by name, never by
 * reset time, so none changes places while it is being read.
 */
export function accountLimitSections(
  accounts: ReadonlyArray<LimitAccount>,
  now: number,
): ReadonlyArray<AccountLimitSection> {
  return collectLimitPools(accounts, now)
    .map((pool) => {
      // The pools already apply the used-up week to the 5-hour window; only that is read here.
      const reported = new Map<string, ServerProviderUsageWindow[]>();
      for (const window of displayLimitWindows(pool)) {
        for (const member of window.members) {
          const list = reported.get(member.account.key);
          if (list) list.push(member.window);
          else reported.set(member.account.key, [member.window]);
        }
      }
      const names = accountNames(pool.accounts);
      return {
        driver: pool.driver,
        label: providerName(pool.driver),
        accounts: pool.accounts
          .map((account, index) => ({
            key: account.key,
            name: names[index]!,
            email: account.email ?? null,
            account,
            windows: limitWindows(pool.driver, reported.get(account.key) ?? []),
          }))
          .sort(
            (left, right) =>
              left.name.localeCompare(right.name) || left.key.localeCompare(right.key),
          ),
      };
    })
    .sort(
      (left, right) =>
        (PROVIDER_RANK[left.driver] ?? 2) - (PROVIDER_RANK[right.driver] ?? 2) ||
        left.label.localeCompare(right.label),
    );
}

/** The 5-hour or weekly window with the least left, of any one account. */
export function tightestAccountWindow(
  sections: ReadonlyArray<AccountLimitSection>,
): { readonly row: AccountLimitRow; readonly window: AccountLimitWindow } | null {
  let tightest: { row: AccountLimitRow; window: AccountLimitWindow } | null = null;
  for (const row of sections.flatMap((section) => section.accounts)) {
    for (const window of row.windows) {
      if (window.kind === "other" || window.remaining === null) continue;
      if (tightest === null || window.remaining < (tightest.window.remaining ?? 0)) {
        tightest = { row, window };
      }
    }
  }
  return tightest;
}
