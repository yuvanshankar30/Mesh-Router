import { type LimitPool, remainingPercent } from "@meshrouter/shared/usageLimits";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { usageTone } from "../../lib/usageTone";
import { isModelLimit, quotaLabel, shortAccountNames } from "../usage/usageLimitCards";

export interface LowestAccountLimit {
  readonly name: string;
  readonly label: string;
  readonly remaining: number;
}

/**
 * The 5-hour or Weekly limit with the least left of any one account. Limits for a single model
 * are left out, since the account still works past them.
 */
export function lowestAccountLimit(pools: readonly LimitPool[]): LowestAccountLimit | null {
  let lowest: LowestAccountLimit | null = null;
  // Claude first, so that it is the one named when two have the same left.
  const ordered = [...pools].sort(
    (left, right) => Number(right.driver === "claudeAgent") - Number(left.driver === "claudeAgent"),
  );
  for (const pool of ordered) {
    const names = shortAccountNames(pool.accounts);
    for (const limit of pool.windows) {
      if (limit.kind !== "session" && limit.kind !== "weekly") continue;
      for (const { account, window } of limit.members) {
        const remaining = remainingPercent(window);
        if (isModelLimit(window) || (lowest && lowest.remaining <= remaining)) continue;
        const { name } = names[pool.accounts.indexOf(account)]!;
        lowest = { name, label: window.label, remaining };
      }
    }
  }
  return lowest;
}

/** What VoiceOver reads for the header's account button. */
export function accountUsageAccessibility(
  name: string,
  limit: LowestAccountLimit | null,
  showUsed: boolean,
  resolve: MessageResolver = mSource,
) {
  return {
    accessibilityLabel: resolve(msg`Usage for ${{ name }}`),
    accessibilityHint: resolve(msg("Opens usage")),
    accessibilityValue: {
      text:
        limit === null
          ? resolve(msg("No usage data"))
          : [limit.name, limit.label, quotaLabel(limit.remaining, showUsed, resolve)].join(", "),
    },
  };
}

/** "jordan123@example.com" shows as "Jordan". */
export function accountDisplayName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const name = local.replace(/\d+$/, "") || local;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The header button's arc: what is left, and only once that is little. */
export function accountUsageArc(remaining: number | null) {
  if (remaining === null) return null;
  const tone = usageTone(remaining);
  // A used-up limit keeps a sliver, or its warning would vanish.
  return tone === "normal" ? null : { tone, percent: Math.max(remaining, 3) };
}
