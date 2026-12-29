import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { runtimeConnectionErrorText } from "../features/connection/environmentStatusText";
import { useWorkspaceEnvironments } from "../state/workspace";
import { unseenComputersAtom } from "./computers";
import { gateSessionAtom } from "./session";

/** What to say where the app has no computer to show: they are off, or not read yet. */
export function useNoComputersText(): string {
  const gt = useGT();
  const computers = useAtomValue(unseenComputersAtom)?.split("\n").filter(Boolean).join(", ");
  const signedIn = useAtomValue(gateSessionAtom, (session) => session.state === "signed-in");
  if (!signedIn) return gt`Add a computer to begin.`;
  return computers
    ? gt`Your computers are off: ${{ computers }}. Turn one on; it appears here by itself.`
    : gt`Looking for your computers. If none appear, check your internet connection.`;
}

/** Computers that are off and have never been seen here, so the list does not hide them. */
export function UnseenComputers() {
  const gt = useGT();
  const labels = useAtomValue(unseenComputersAtom);
  if (!labels) return null;
  return (
    <View className="gap-1 px-4 pt-3">
      {labels.split("\n").map((environment) => (
        <Text key={environment} className="text-sm text-foreground-muted">
          {gt`${{ environment }} is offline`}
        </Text>
      ))}
    </View>
  );
}

/** Under the chats: the computers whose chats are missing from the list, and why. */
export function MissingComputers() {
  const m = useMessages();
  const refused = useWorkspaceEnvironments().filter(
    (environment) => environment.isEnabled && environment.connectionState === "error",
  );
  return (
    <>
      <UnseenComputers />
      {refused.map((environment) => (
        <Text key={environment.environmentId} className="px-4 pt-3 text-sm text-foreground-muted">
          {runtimeConnectionErrorText(environment, m) ?? environment.environmentLabel}
        </Text>
      ))}
    </>
  );
}
