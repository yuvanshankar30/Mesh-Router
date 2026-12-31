import type { ReactNode } from "react";
import { View } from "react-native";

import { useWaitShown } from "../../lib/useWaitShown";

/** Holds its children's space, and shows them only for a wait worth showing. */
export function Delayed(props: { readonly children: ReactNode; readonly className?: string }) {
  const shown = useWaitShown();
  return (
    <View className={props.className} style={{ opacity: shown ? 1 : 0 }}>
      {props.children}
    </View>
  );
}
