import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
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
      className="max-w-full shrink-0 flex-row flex-wrap items-center gap-x-[6px]"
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
