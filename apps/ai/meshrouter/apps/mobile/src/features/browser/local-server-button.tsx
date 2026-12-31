import { part, plural, useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { ControlText as AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";

export function LocalServerButton(props: {
  /** The chat's local servers' ports, at least one. */
  readonly ports: ReadonlyArray<number>;
  readonly onPress: () => void;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const count = props.ports.length;
  const port = props.ports[0]!;
  const label =
    count === 1
      ? gt`Open localhost:${{ port }}`
      : gt`${plural(
          { count },
          {
            one: part`${{ count }} local server`,
            other: part`${{ count }} local servers`,
          },
        )}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={props.onPress}
      className="h-11 min-w-0 shrink flex-row items-center justify-center gap-2 rounded-full px-3 active:bg-subtle"
    >
      <SymbolView name="server.rack" size={18} tintColorClassName="accent-icon" type="monochrome" />
      <AppText numberOfLines={1} className="shrink font-mesh-medium text-xs text-foreground">
        {props.compact ? (count === 1 ? `:${port}` : String(count)) : label}
      </AppText>
    </Pressable>
  );
}
