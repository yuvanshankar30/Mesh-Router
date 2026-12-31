import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { isGateApp } from "../../gate/isGateApp";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  return (
    <SettingsScreen title={gt`Notifications`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-[16px] pt-4"
      >
        <Text className="text-base text-foreground-muted">
          {isGateApp
            ? gt`MeshRouter does not send notifications to phones yet. Open the app to see new replies.`
            : gt`Notifications require ${{ product: "MeshRouter Connect" }} in this app build.`}
        </Text>
      </ScrollView>
    </SettingsScreen>
  );
}
