import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { useDeadlinePassed } from "../../lib/clock";

/** Holds its children's space, and shows them only when the wait has lasted 300 ms. */
export function Delayed(props: { readonly children: ReactNode; readonly className?: string }) {
  const [deadline] = useState(() => Date.now() + 300);
  const passed = useDeadlinePassed(deadline);
  return (
    <View className={props.className} style={{ opacity: passed ? 1 : 0 }}>
      {props.children}
    </View>
  );
}
