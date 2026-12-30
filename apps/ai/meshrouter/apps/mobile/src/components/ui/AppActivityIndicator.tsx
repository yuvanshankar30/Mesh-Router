import { ActivityIndicator, type ActivityIndicatorProps } from "react-native";

import { useWaitShown } from "../../lib/useWaitShown";

/** Holds its place from the start, and shows itself only for a wait worth showing. */
export function AppActivityIndicator({ style, ...props }: ActivityIndicatorProps) {
  const shown = useWaitShown(props.animating ?? true);
  return <ActivityIndicator {...props} style={[style, { opacity: shown ? 1 : 0 }]} />;
}
