import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

/** The guest's name above their message, where "Sent by MeshRouter" sits for server messages. */
export function GuestMessageName(props: { readonly name: string }) {
  const gt = useGT();
  return (
    <Text
      accessibilityLabel={gt`${{ name: props.name }} (guest)`}
      className="mb-1 pr-1 font-mesh-medium text-2xs text-foreground-muted"
      numberOfLines={1}
    >
      {props.name}
    </Text>
  );
}

/** First child of a sent guest bubble: a grey wash that sets it apart from one's own. */
export function GuestBubbleTint() {
  return <View pointerEvents="none" className="absolute inset-0 rounded-[20px] bg-subtle" />;
}

/** A pending guest bubble has a dashed edge and no fill. */
export const GUEST_PENDING_BUBBLE_CLASS_NAME =
  "min-w-0 rounded-[20px] border border-dashed border-foreground-muted/40 bg-transparent px-3.5 py-2.5";
