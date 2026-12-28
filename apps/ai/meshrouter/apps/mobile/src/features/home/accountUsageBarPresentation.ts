import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

const MIN_HEIGHT = 52;

/** What VoiceOver reads for the account bar, whose ring shows how much is used. */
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

/** Grows with the name's line, so large text is not clipped. */
export function accountUsageBarHeight(lineHeight: number, fontScale: number): number {
  return Math.max(MIN_HEIGHT, Math.ceil(lineHeight * fontScale) + 16);
}
