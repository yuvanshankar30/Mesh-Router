import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { isProviderAvailable } from "@meshrouter/contracts/server";
import { providerClients } from "@meshrouter/client-runtime/provider-clients";
import {
  collectAccountsWithoutLimits,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  type LimitAccount,
  type LimitPresentations,
  paceRemainingPercent,
  usageLimitDisplayPercent,
} from "@meshrouter/shared/usageLimits";
import { collectExternalUsageLinks, collectLimitNotices } from "@meshrouter/shared/usageLimitsCopy";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { Fragment, type ReactNode, use, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { lineLimit } from "../../lib/lineLimit";
import { useWaitShown } from "../../lib/useWaitShown";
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
import { UsageLine } from "./UsageBar";
import { ManageUsageLink, ResetCredits } from "./UsageLimitsSection";
import {
  compareProviderCards,
  resetCreditsLabel,
  type UsageAccountBlock,
  type UsageAccountRow,
  type UsageLimitCard,
  usageLimitCard,
  usageLines,
} from "./usageLimitCards";

const CARD_CLASS_NAME = "rounded-[24px] border-continuous bg-grouped-card p-[16px]";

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

/** One account: its name, then a line for each of its windows. */
function AccountBlock(props: {
  readonly block: UsageAccountBlock;
  /** Opens the account's page; a quota source's account has none. */
  readonly onPress?: () => void;
}) {
  const { block, onPress } = props;
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const button = onPress
    ? ({ accessibilityRole: "button", onAccessibilityTap: onPress } as const)
    : {};
  const content = (
    <>
      <View
        accessible
        {...button}
        accessibilityLabel={block.spoken}
        accessibilityHint={onPress ? gt`Opens the account` : undefined}
        className={cn("flex-row items-center gap-2", fontScale >= LARGE_TEXT_SCALE && "flex-wrap")}
      >
        <Text
          textRole="rowTitle"
          className="shrink font-mesh-medium"
          numberOfLines={lineLimit(1, fontScale)}
          ellipsizeMode="middle"
        >
          {block.name}
        </Text>
        {block.tag ? (
          <Text textRole="rowDetail" className="max-w-[60%] shrink-0 text-foreground-muted">
            {block.tag}
          </Text>
        ) : null}
        <View className="ml-auto flex-row items-center gap-3">
          <ResetCreditCount count={block.resetCredits} />
          {onPress ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
          ) : null}
        </View>
      </View>
      <View className="mt-[8px] gap-[12px]">
        {block.lines.map((line) => (
          <View key={line.key} accessible {...button} accessibilityLabel={line.spoken}>
            <UsageLine line={line} />
          </View>
        ))}
      </View>
    </>
  );
  return onPress ? (
    // Not one element for VoiceOver: each window is read by itself, and each opens the account.
    <Pressable accessible={false} onPress={onPress} className="active:opacity-60">
      {content}
    </Pressable>
  ) : (
    <View>{content}</View>
  );
}

/** The accounts of one card, divided by a line. */
function AccountBlocks<Block extends UsageAccountBlock>(props: {
  readonly blocks: readonly Block[];
  readonly onPress?: (block: Block) => void;
}) {
  const { onPress } = props;
  return props.blocks.map((block, index) => (
    <Fragment key={block.key}>
      {index > 0 ? <View className="my-[16px] h-px bg-border-subtle" /> : null}
      <AccountBlock block={block} {...(onPress ? { onPress: () => onPress(block) } : {})} />
    </Fragment>
  ));
}

function CardHeading(props: { readonly icon?: ReactNode; readonly title: string }) {
  return (
    <View className="mb-[12px] flex-row items-center gap-2">
      {props.icon}
      <Text
        textRole="rowTitle"
        accessibilityRole="header"
        className="min-w-0 flex-1 font-mesh-medium text-foreground-muted"
      >
        {props.title}
      </Text>
    </View>
  );
}

function LimitCard(props: {
  readonly card: UsageLimitCard;
  readonly environmentIds: readonly string[] | null;
}) {
  const { card } = props;
  const navigation = useNavigation();
  const openAccount = (row: UsageAccountRow) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: row.account.key,
      environmentIds: props.environmentIds,
    });
  return (
    <View className={CARD_CLASS_NAME}>
      <CardHeading icon={<ProviderIcon provider={card.driver} size={20} />} title={card.provider} />
      <AccountBlocks blocks={card.accounts} onPress={openAccount} />
    </View>
  );
}

function showEmptyPlan(driver: LimitAccount["driver"], limits: LimitAccount["limits"]) {
  return (
    (driver === "claudeAgent" || driver === "codex") &&
    limits.windows.length === 0 &&
    !limits.unavailable &&
    !limits.needsUsageAccess &&
    !limits.externalUsage
  );
}

// Accounts with two missing rows are already explained by their card.
function remainingNotices(selected: LimitPresentations): LimitPresentations {
  return new Map(
    Array.from(selected, ([id, { entry, serverConfig }]) => [
      id,
      {
        entry,
        serverConfig: serverConfig && {
          ...serverConfig,
          providers: serverConfig.providers.filter(
            (provider) =>
              !isProviderAvailable(provider) ||
              !provider.usageLimits ||
              !showEmptyPlan(provider.driver, provider.usageLimits),
          ),
        },
      },
    ]),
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
  const pools = collectLimitPools(collectLimitAccounts(selected, showEmptyPlan), now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const remaining = remainingNotices(selected);
  const notices = collectLimitNotices(remaining, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const withoutLimits = collectAccountsWithoutLimits(remaining);
  const gt = useGT();
  const environmentIds = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];
  const limitCards = [
    ...quotaSources.map((source) => ({
      driver: undefined,
      label: source.label,
      element: (
        <View key={source.key} className={CARD_CLASS_NAME}>
          <CardHeading title={source.label} />
          <AccountBlocks
            blocks={(source.quotaAccounts ?? []).map((account) => ({
              key: account.id,
              name: account.label,
              tag: null,
              lines: usageLines(
                account.windows.map((window) => ({ window })),
                { driver: undefined, who: [account.label], now, showUsed, resolve: m },
              ),
              resetCredits: 0,
              spoken: account.label,
            }))}
          />
        </View>
      ),
    })),
    ...pools.map((pool) => {
      const card = usageLimitCard(pool, { now, showUsed, resolve: m });
      return {
        driver: card.driver,
        label: card.provider,
        element: <LimitCard key={pool.driver} card={card} environmentIds={environmentIds} />,
      };
    }),
  ].sort(compareProviderCards);
  const cards = [
    ...limitCards.map((card) => card.element),
    ...externalLinks.map((link) => (
      <View key={`${link.driver}:${link.url}`} className={cn("gap-2", CARD_CLASS_NAME)}>
        <Text textRole="rowTitle" className="font-mesh-medium">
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
          <Text textRole="rowTitle" className="min-w-0 flex-1 font-mesh-medium">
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
  const empty = cards.length === 0 && notices.length === 0 && failedLabels.length === 0;
  const saysEmpty = useWaitShown(empty);
  return (
    <View className="gap-[20px]">
      {empty ? (
        // Computers may still be connecting, so the space stays blank for a moment.
        <Text
          accessibilityElementsHidden={!saysEmpty}
          className={cn(
            "py-12 text-center text-base text-foreground-muted",
            !saysEmpty && "opacity-0",
          )}
        >
          {selected.size > 0
            ? gt`No provider on the selected computers reports subscription limits.`
            : selectedEnvironmentIds === null
              ? gt`Connect a computer to see usage.`
              : gt`Select a computer to see limits.`}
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
              <Text
                key={notice}
                className="text-row-detail font-mesh-medium text-warning-foreground"
              >
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-row-detail font-mesh-medium text-warning-foreground">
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
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected, showEmptyPlan);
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
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[20px] px-[16px] pt-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !row ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected computers.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2 px-[8px]">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text textRole="pageTitle" className="min-w-0 flex-1 font-mesh-semibold">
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
              {row.allLines.map((line) => {
                const { window } = line;
                const evenPace = window ? paceRemainingPercent(window, now) : null;
                return (
                  <View key={line.key}>
                    <View accessible accessibilityLabel={line.spoken}>
                      <UsageLine line={line} />
                    </View>
                    <View className="mt-[6px] gap-0.5">
                      {window?.resetsAt ? (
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
                    </View>
                  </View>
                );
              })}
            </View>
            <View className={cn("gap-2", CARD_CLASS_NAME)}>
              <Text className="text-sm font-mesh-medium text-foreground">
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
                <Text className="text-sm font-mesh-medium text-foreground">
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
