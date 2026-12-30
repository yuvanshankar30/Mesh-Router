import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  collectAccountsWithoutLimits,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { collectExternalUsageLinks, collectLimitNotices } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { Fragment, type ReactNode, use, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { lineLimit } from "../../lib/lineLimit";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { UsageBar } from "./UsageBar";
import { ManageUsageLink, ResetCredits } from "./UsageLimitsSection";
import {
  quotaLabel,
  resetCreditsLabel,
  resetLabel,
  type UsageAccountRow,
  type UsageLimitCard,
  type UsageWindowBlock,
  usageLimitCard,
} from "./usageLimitCards";

const CARD_CLASS_NAME = "rounded-[24px] border-continuous bg-grouped-card p-[16px]";

function WindowMeter(props: {
  readonly label: ReactNode;
  readonly description?: string | undefined;
  readonly window: Pick<UsageWindowBlock, "quota" | "percent" | "tone">;
  readonly children?: ReactNode;
}) {
  const largeText = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  return (
    <View>
      <View className={largeText ? "gap-1" : "flex-row items-center justify-between gap-3"}>
        {typeof props.label === "string" ? (
          <Text textRole="rowTitle" className={largeText ? undefined : "min-w-0 flex-1"}>
            {props.label}
          </Text>
        ) : (
          props.label
        )}
        <Text textRole="rowTitle" className="tabular-nums">
          {props.window.quota}
        </Text>
      </View>
      {props.description ? (
        <Text textRole="rowDetail" className="mt-0.5 text-foreground-muted">
          {props.description}
        </Text>
      ) : null}
      <View className="mt-[8px]">
        <UsageBar percent={props.window.percent} tone={props.window.tone} />
      </View>
      {props.children}
    </View>
  );
}

function WindowBlock(props: { readonly window: UsageWindowBlock; readonly heading?: ReactNode }) {
  const { window } = props;
  return (
    <WindowMeter
      label={props.heading ?? window.label}
      description={window.description}
      window={window}
    >
      {window.reset || window.pace ? (
        <View className="mt-[6px] flex-row flex-wrap items-center justify-between gap-x-3">
          <Text textRole="rowDetail" className="shrink tabular-nums text-foreground-muted">
            {window.reset}
          </Text>
          {window.pace ? (
            <Text textRole="rowDetail" className="text-foreground-muted">
              {window.pace}
            </Text>
          ) : null}
        </View>
      ) : null}
    </WindowMeter>
  );
}

function ResetCreditCount({ count }: { readonly count: number }) {
  const m = useMessages();
  if (count === 0) return null;
  return (
    <View
      className="shrink-0 flex-row items-center gap-1"
      accessible
      accessibilityLabel={resetCreditsLabel(count, m)}
    >
      <SymbolView name="ticket" size={14} tintColorClassName="accent-icon-muted" />
      <Text textRole="rowDetail" className="tabular-nums text-foreground-muted">
        {count}
      </Text>
    </View>
  );
}

function AccountRow(props: { readonly row: UsageAccountRow; readonly onPress: () => void }) {
  const { row } = props;
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.spoken}
      accessibilityHint={gt`Opens the account`}
      onPress={props.onPress}
      className="min-h-[44px] flex-row items-center gap-3 py-1.5 active:opacity-60"
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <View className={cn("flex-row items-center", fontScale >= LARGE_TEXT_SCALE && "flex-wrap")}>
          <Text textRole="rowDetail" numberOfLines={lineLimit(1, fontScale)} className="shrink">
            {row.name}
          </Text>
          {row.tag ? (
            <Text textRole="rowDetail" className="max-w-[70%] shrink-0 text-foreground-muted">
              {" · "}
              {row.tag}
            </Text>
          ) : null}
        </View>
        <Text textRole="label" className="tabular-nums text-foreground-muted">
          {row.windows.map((window, index) => (
            <Fragment key={`${window.kind}:${window.id}`}>
              {index > 0 ? " · " : null}
              {window.label ? `${window.label} ` : null}
              {window.tone === "critical" ? (
                <Text
                  textRole="label"
                  className="font-t3-medium tabular-nums text-status-failed"
                >{`${window.percent}%`}</Text>
              ) : (
                `${window.percent}%`
              )}
            </Fragment>
          ))}
        </Text>
      </View>
      <ResetCreditCount count={row.resetCredits} />
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

function LimitCard(props: {
  readonly card: UsageLimitCard;
  readonly environmentIds: readonly string[] | null;
}) {
  const { card } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const { fontScale } = useWindowDimensions();
  const single = card.accounts.length === 1 ? card.accounts[0] : undefined;
  const openAccount = (
    row: UsageAccountRow,
    window: Pick<UsageWindowBlock, "id" | "kind"> | undefined,
  ) => {
    if (!window) return;
    navigation.navigate("SettingsUsageAccount", {
      accountKey: row.account.key,
      windowId: window.id,
      windowKind: window.kind,
      environmentIds: props.environmentIds,
    });
  };
  const heading = (
    <View className="min-w-0 shrink grow flex-row items-center gap-2">
      <ProviderIcon provider={card.driver} size={20} />
      <View className="min-w-0 flex-1">
        <Text textRole="rowTitle" accessibilityRole="header" className="font-t3-medium">
          {card.provider}
        </Text>
        {single && (single.name !== card.provider || single.tag) ? (
          <Text
            textRole="rowDetail"
            numberOfLines={lineLimit(1, fontScale)}
            className="text-foreground-muted"
          >
            {[single.name === card.provider ? null : single.name, single.tag]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        ) : null}
      </View>
      <ResetCreditCount count={card.resetCredits} />
    </View>
  );
  const inlineHeading = card.windows.length === 1 && card.windows[0]?.label === null;
  return (
    <View className={cn("gap-[20px]", CARD_CLASS_NAME)}>
      {inlineHeading ? null : heading}
      {card.windows.map((window) => {
        const key = `${window.kind}:${window.id}`;
        const block = <WindowBlock window={window} heading={inlineHeading ? heading : undefined} />;
        return single ? (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={window.spoken}
            accessibilityHint={gt`Opens the account`}
            onPress={() => openAccount(single, window)}
            className="min-h-[44px] justify-center active:opacity-60"
          >
            {block}
          </Pressable>
        ) : (
          <View key={key} accessible accessibilityLabel={window.spoken}>
            {block}
          </View>
        );
      })}
      {single ? null : (
        <View className="mt-[4px]">
          <Text
            textRole="rowDetail"
            accessibilityRole="header"
            className="mb-1 text-foreground-muted"
          >
            {gt({ context: "heading for the accounts of one provider" })`Accounts`}
          </Text>
          {card.accounts.map((row) => (
            <AccountRow
              key={row.account.key}
              row={row}
              onPress={() => openAccount(row, row.lowest)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const withoutLimits = collectAccountsWithoutLimits(selected);
  const gt = useGT();
  const environmentIds = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];
  const cards = [
    ...quotaSources.map((source) => (
      <View key={source.key} className={cn("gap-3", CARD_CLASS_NAME)}>
        <Text textRole="rowTitle" className="font-t3-medium">
          {source.label}
        </Text>
        {source.quotaAccounts?.map((account) => (
          <View key={account.id} className="gap-1">
            <Text textRole="rowDetail">{account.label}</Text>
            {account.windows.map((window) => {
              const reset = resetLabel(window, now, m);
              return (
                <View key={window.id} className="flex-row flex-wrap justify-between gap-x-3">
                  <Text textRole="label" className="shrink text-foreground-muted">
                    {window.label}
                  </Text>
                  <Text textRole="label" className="tabular-nums text-foreground-muted">
                    {quotaLabel(remainingPercent(window), showUsed, m)}
                    {reset ? ` · ${reset}` : ""}
                  </Text>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    )),
    ...pools.map((pool) => (
      <LimitCard
        key={pool.driver}
        card={usageLimitCard(pool, { now, showUsed, resolve: m })}
        environmentIds={environmentIds}
      />
    )),
    ...externalLinks.map((link) => (
      <View key={`${link.driver}:${link.url}`} className={cn("gap-2", CARD_CLASS_NAME)}>
        <Text textRole="rowTitle" className="font-t3-medium">
          {link.label}
        </Text>
        <Text textRole="label" className="text-foreground-muted">
          {link.accounts.join(", ")}
        </Text>
        {link.message ? (
          <Text textRole="rowDetail" className="text-foreground-muted">
            {link.message}
          </Text>
        ) : null}
        <ManageUsageLink url={link.url} />
      </View>
    )),
    ...withoutLimits.map(({ key, driver, accounts }) => (
      <View key={key} className={cn("gap-2", CARD_CLASS_NAME)}>
        <View className="flex-row items-center gap-2">
          <ProviderIcon provider={driver} size={20} />
          <Text textRole="rowTitle" className="min-w-0 flex-1 font-t3-medium">
            {providerClients.get(driver)?.label ?? driver}
          </Text>
        </View>
        <Text textRole="label" className="text-foreground-muted">
          {accounts.join(", ")}
        </Text>
        <Text textRole="rowDetail" className="text-foreground-muted">
          {gt`No limits reported.`}
        </Text>
      </View>
    )),
  ];
  return (
    <View className="gap-[20px]">
      {cards.length === 0 && notices.length === 0 && failedLabels.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt`Select an environment to see limits.`
            : gt`No provider on the selected environments reports subscription limits.`}
        </Text>
      ) : null}
      {wide && cards.length > 1 ? (
        <View className="flex-row gap-[20px]">
          {[0, 1].map((column) => (
            <View key={column} className="min-w-0 flex-1 gap-[20px]">
              {cards.filter((_, index) => index % 2 === column)}
            </View>
          ))}
        </View>
      ) : (
        cards
      )}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-[24px] border-continuous bg-warning p-[16px]"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-row-detail font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-row-detail font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const pool = collectLimitPools(accounts, now).find(
    (candidate) => candidate.driver === account?.driver,
  );
  const row =
    pool &&
    usageLimitCard(pool, { now, showUsed, resolve: m }).accounts.find(
      (candidate) => candidate.account.key === accountKey,
    );
  const isOpened = (window: { readonly id: string; readonly kind: string }) =>
    window.id === windowId && window.kind === windowKind;
  const windows = [
    ...(row?.allWindows.filter(isOpened) ?? []),
    ...(row?.allWindows.filter((window) => !isOpened(window)) ?? []),
  ];
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[20px] px-[16px] pt-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !row || windows.length === 0 ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2 px-[8px]">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text textRole="pageTitle" className="min-w-0 flex-1 font-t3-semibold">
                  {[row.name, row.tag].filter(Boolean).join(" · ")}
                </Text>
              </View>
              {row.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? row.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className={cn("gap-6", CARD_CLASS_NAME)}>
              {windows.map(({ window, restoresPercent, ...meter }) => {
                const evenPace = paceRemainingPercent(window, now);
                return (
                  <WindowMeter
                    key={`${meter.kind}:${meter.id}`}
                    label={meter.label ?? window.label}
                    window={meter}
                  >
                    <View className="mt-[6px] gap-0.5">
                      {window.resetsAt ? (
                        <Text selectable textRole="rowDetail" className="text-foreground-muted">
                          <T>
                            Resets{" "}
                            <Var>
                              {new Date(window.resetsAt).toLocaleString(undefined, {
                                dateStyle: "medium",
                                timeStyle: "short",
                              })}
                            </Var>
                          </T>
                        </Text>
                      ) : null}
                      {evenPace !== null ? (
                        <Text textRole="rowDetail" className="text-foreground-muted">
                          {showUsed ? (
                            <T>
                              Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used
                              by now
                            </T>
                          ) : (
                            <T>
                              Even pace: <Var>{evenPace}</Var>% left by now
                            </T>
                          )}
                        </Text>
                      ) : null}
                      {restoresPercent > 0 ? (
                        <Text textRole="rowDetail" className="text-foreground-muted">
                          <T>
                            Restores <Var>{restoresPercent}</Var>% of the pool
                          </T>
                        </Text>
                      ) : null}
                    </View>
                  </WindowMeter>
                );
              })}
            </View>
            <View className={cn("gap-2", CARD_CLASS_NAME)}>
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className={cn("gap-3", CARD_CLASS_NAME)}>
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
