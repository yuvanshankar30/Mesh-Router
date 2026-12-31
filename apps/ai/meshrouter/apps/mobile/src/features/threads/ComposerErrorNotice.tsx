import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { Notice } from "../../components/ui/Notice";

export function ComposerErrorNotice(props: {
  readonly message: string;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  return (
    <View className="px-[16px] pb-[12px]">
      <Notice
        message={props.message}
        icon="exclamationmark.circle"
        iconTone="danger"
        floating
        onDismiss={props.onDismiss}
        dismissLabel={gt`Dismiss error`}
      />
    </View>
  );
}

/** Why the chat's last run failed: four lines of it, and a tap shows the rest. */
export function ThreadFailedNotice(props: { readonly message: string }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { height } = useWindowDimensions();
  const title = gt`Failed`;
  return (
    <ScrollView
      style={{ flexGrow: 0, maxHeight: height / 3 }}
      contentInsetAdjustmentBehavior="never"
      keyboardShouldPersistTaps="always"
      nestedScrollEnabled
      bounces={false}
    >
      <Pressable
        accessible
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${title} ${props.message}`}
        className="px-[16px] pb-[12px]"
        onPress={() => setExpanded((value) => !value)}
      >
        <Notice
          title={title}
          message={props.message}
          messageLines={expanded ? undefined : 4}
          tone="danger"
          icon="exclamationmark.circle"
        />
      </Pressable>
    </ScrollView>
  );
}
