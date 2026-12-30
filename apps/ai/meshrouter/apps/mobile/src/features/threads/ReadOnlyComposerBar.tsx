import type { ReactNode } from "react";
import { View } from "react-native";

/**
 * What stands where the composer would for a thread that takes no messages. `children` say what
 * the thread is and how it is doing, then any actions.
 */
export function ReadOnlyComposerBar(props: { readonly children: ReactNode }) {
  return (
    // The Button's pill radius plus the 8px inset, so its corner runs concentric.
    // Fixed rather than rounded-full: large text would otherwise grow the curve into the text.
    <View className="flex-row items-center gap-3 rounded-[30px] android:rounded-[32px] bg-grouped-card py-2 pe-2 ps-4">
      {props.children}
    </View>
  );
}
