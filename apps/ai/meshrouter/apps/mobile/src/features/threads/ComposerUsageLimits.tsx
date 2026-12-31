import { providerClients } from "@meshrouter/client-runtime/provider-clients";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { UsageLimitsReport } from "@meshrouter/contracts/providerUsageLimits";
import { T, useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { shortAccountNames } from "../usage/usageLimitCards";
import { AccountLimits, ResetCredits } from "../usage/UsageLimitsSection";

/** Each account's short name, in the report's order. A tag parts equal names of one provider. */
function reportNames(report: UsageLimitsReport) {
  const named = report.accounts.map((account) => ({
    driver: account.driver,
    key: account.id,
    email: account.email,
    // A login's name is its own, or its instance's id when it has several; a hub's is its label.
    displayName: account.instanceId
      ? account.displayName?.trim() ||
        (String(account.instanceId) !== String(account.driver) ? account.instanceId : null)
      : (account.displayName ?? account.label),
  }));
  const names = new Map(
    [...new Set(named.map((account) => account.driver))].flatMap((driver) => {
      const own = named.filter((account) => account.driver === driver);
      return shortAccountNames(own).map((short, index) => [own[index]!, short] as const);
    }),
  );
  return named.map((account) => names.get(account)!);
}

export function ComposerUsageLimits({
  report,
  environmentId,
  maxHeight,
  onClose,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly maxHeight: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const now = Date.parse(report.createdAt);
  const names = reportNames(report);
  const close = (
    <Pressable
      accessibilityLabel={gt`Dismiss usage limits`}
      accessibilityRole="button"
      hitSlop={12}
      onPress={onClose}
      className="-me-1 p-1 active:opacity-60"
    >
      <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" type="monochrome" />
    </Pressable>
  );
  return (
    <View className="overflow-hidden rounded-[20px] border-continuous bg-card">
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight }}>
        {report.accounts.map((account, index) => {
          const resetCreditInput =
            account.resetCreditInput ??
            (account.instanceId ? { instanceId: account.instanceId } : undefined);
          const { name, tag } = names[index]!;
          return (
            <AccountLimits
              key={account.id}
              driver={account.driver}
              name={name}
              tag={tag}
              provider={providerClients.get(account.driver)?.label ?? account.driver}
              detail={account.plan}
              limits={account.limits}
              now={now}
              trailing={index === 0 ? close : undefined}
              footer={
                resetCreditInput && account.limits.resetCredits ? (
                  <ResetCredits
                    dense
                    environmentId={environmentId}
                    input={resetCreditInput}
                    credits={account.limits.resetCredits}
                    now={now}
                  />
                ) : undefined
              }
            />
          );
        })}
        {report.accounts.length === 0 ? (
          <View className="flex-row items-center gap-3 px-[16px] pt-3">
            <Text className="min-w-0 flex-1 text-base text-foreground">
              <T>Usage limits</T>
            </Text>
            {close}
          </View>
        ) : null}
        {report.notices.map((notice) => (
          <Text key={notice} className="px-[16px] py-3 text-xs text-foreground-muted">
            {notice}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}
