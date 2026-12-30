import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { usageTone } from "../../lib/usageTone";

/** What VoiceOver reads for the header's account button. */
export function accountUsageAccessibility(
  name: string,
  usedPercent: number | null,
  resolve: MessageResolver = mSource,
) {
  const percent = usedPercent === null ? null : Math.round(usedPercent);
  return {
    accessibilityLabel: resolve(msg`Usage for ${{ name }}`),
    accessibilityHint: resolve(msg("Opens usage")),
    accessibilityValue: {
      text: resolve(percent === null ? msg("No usage data") : msg`${{ percent }}% used`),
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
export function accountUsageArc(usedPercent: number | null) {
  if (usedPercent === null) return null;
  const remaining = Math.min(100, Math.max(0, 100 - usedPercent));
  const tone = usageTone(remaining);
  // A used-up limit keeps a sliver, or its warning would vanish.
  return tone === "normal" ? null : { tone, percent: Math.max(remaining, 3) };
}
