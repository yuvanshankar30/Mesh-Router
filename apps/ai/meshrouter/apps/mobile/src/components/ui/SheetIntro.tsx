import { View } from "react-native";

import { AppText as Text } from "./AppText";
import type { SheetIntroProps } from "./SheetIntro.types";
export type { SheetIntroProps } from "./SheetIntro.types";

export function SheetIntro(props: SheetIntroProps) {
  return (
    <View className="items-center gap-1 pt-2 pb-1">
      {props.eyebrow ? (
        <Text textRole="rowDetail" className="text-foreground-muted">
          {props.eyebrow}
        </Text>
      ) : null}
      <Text textRole="pageTitle" className="text-center font-mesh-semibold">
        {props.title}
      </Text>
      <Text className="text-center text-sm leading-normal text-foreground-secondary">
        {props.description}
      </Text>
    </View>
  );
}
