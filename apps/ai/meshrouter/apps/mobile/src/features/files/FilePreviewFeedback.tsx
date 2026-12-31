import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useWaitShown } from "../../lib/useWaitShown";

// Opening one file goes through several loaders, each its own component. One that takes over from a
// loader on screen shows at once, or the spinner would blink at every step.
const TAKEOVER_MS = 100;
let loadersShown = 0;
let lastShownAt = -Infinity;

function useLoaderShown(): boolean {
  const [takesOver] = useState(() => loadersShown > 0 || Date.now() - lastShownAt < TAKEOVER_MS);
  const waited = useWaitShown();
  const shown = waited || takesOver;
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- counts the loaders on screen for the next one that mounts
  useEffect(() => {
    if (!shown) return;
    loadersShown += 1;
    return () => {
      loadersShown -= 1;
      lastShownAt = Date.now();
    };
  }, [shown]);
  return shown;
}

export function FilePreviewLoading(props: {
  readonly message: string;
  readonly background?: "sheet" | "card";
}) {
  const shown = useLoaderShown();
  return (
    <View
      className={cn(
        "flex-1 items-center justify-center px-6",
        props.background === "card" ? "bg-card" : "bg-sheet",
      )}
    >
      <View className="items-center gap-3" style={{ opacity: shown ? 1 : 0 }}>
        <AppActivityIndicator immediate />
        <Text className="text-center text-sm text-foreground-muted">{props.message}</Text>
      </View>
    </View>
  );
}

export function FilePreviewNotice(props: { readonly title?: string; readonly children: string }) {
  return (
    <View className="bg-warning px-4 py-2">
      {props.title ? (
        <Text className="text-2xs font-mesh-medium text-warning-foreground">{props.title}</Text>
      ) : null}
      <Text className="text-xs leading-snug text-warning-foreground">{props.children}</Text>
    </View>
  );
}
