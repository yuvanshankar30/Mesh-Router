import { ActivityIndicator, type ActivityIndicatorProps } from "react-native";

import { useWaitShown } from "../../lib/useWaitShown";

/** Holds its place from the start, and shows itself only for a wait worth showing. */
export function AppActivityIndicator({
  style,
  immediate = false,
  ...props
}: ActivityIndicatorProps & {
  /** For a spinner whose parent already waits. */
  readonly immediate?: boolean;
}) {
  const animating = props.animating ?? true;
  const waited = useWaitShown(animating);
  const shown = waited || (immediate && animating);
  return <ActivityIndicator {...props} style={[style, { opacity: shown ? 1 : 0 }]} />;
}
