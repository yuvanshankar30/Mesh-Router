import { part, plural, useGT } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import { AppText } from "./AppText";

/** Changed lines, such as "+31 −4". Draws nothing when nothing changed. */
export function DiffCounts(props: {
  readonly additions: number;
  readonly deletions: number;
  readonly size?: "row" | "small";
  /** Says whose lines these are, such as a pull request's. */
  readonly accessibilityLabel?: string;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  // Only then: at normal sizes a rounded width would put short counts on two lines.
  const wraps = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  if (props.additions <= 0 && props.deletions <= 0) return null;
  const added = props.additions.toLocaleString(locale);
  const removed = props.deletions.toLocaleString(locale);
  const textRole = props.size === "small" ? "label" : "rowDetail";
  return (
    <View
      accessible
      accessibilityLabel={
        props.accessibilityLabel ??
        gt`${plural(
          { count: props.additions },
          {
            one: part`${{ added }} line added`,
            other: part`${{ added }} lines added`,
          },
        )}, ${{ removed }} removed`
      }
      className={cn("shrink-0 flex-row items-center gap-x-[6px]", wraps && "max-w-full flex-wrap")}
    >
      <AppText textRole={textRole} numberOfLines={1} className="tabular-nums text-diff-added">
        +{added}
      </AppText>
      <AppText textRole={textRole} numberOfLines={1} className="tabular-nums text-diff-removed">
        −{removed}
      </AppText>
    </View>
  );
}
