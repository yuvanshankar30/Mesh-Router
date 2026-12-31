import {
  getProviderSignInEndWarning,
  providerSignInEndMessage,
} from "@meshrouter/client-runtime/provider-status";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useProviderSignInDismissal } from "./useProviderSignInDismissal";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

export function ProviderSignInBanner({
  provider,
  environmentId,
}: {
  provider: ServerProvider | null;
  environmentId: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const warning = getProviderSignInEndWarning(provider);
  const { visible, dismiss } = useProviderSignInDismissal(provider, environmentId);
  if (!warning || !visible) return null;

  return (
    <View className="flex-row items-center gap-2 px-3 py-2">
      <Text accessibilityLiveRegion="polite" className="min-w-0 flex-1 text-xs text-foreground">
        {providerSignInEndMessage(warning, messages, locale)}
      </Text>
      <Pressable
        accessibilityLabel={gt`Dismiss sign-in warning`}
        accessibilityRole="button"
        className="size-7 items-center justify-center active:opacity-70"
        hitSlop={8}
        onPress={dismiss}
      >
        <SymbolView
          name="xmark"
          size={12}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
