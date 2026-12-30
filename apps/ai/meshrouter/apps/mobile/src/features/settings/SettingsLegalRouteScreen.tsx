import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SettingsLegalDocumentRouteScreen } from "./components/SettingsLegalDocumentRouteScreen";
import { LEGAL_URL } from "./lib/legal-document-url";

export function SettingsLegalRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const title = gt({ context: "legal documents page title" })`Legal`;
  if (LEGAL_URL !== null) {
    return <SettingsLegalDocumentRouteScreen documentName={title} documentUrl={LEGAL_URL} />;
  }
  // A link can still open this page in a build that has no address, so it must close.
  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={title}
        accessibilityLabel={gt`Close legal document`}
        onClose={() => navigation.goBack()}
      />
      <View className="flex-1 items-center justify-center px-8">
        <Text className="text-center text-base text-foreground-muted">
          {gt`This build has no legal page.`}
        </Text>
      </View>
    </View>
  );
}
