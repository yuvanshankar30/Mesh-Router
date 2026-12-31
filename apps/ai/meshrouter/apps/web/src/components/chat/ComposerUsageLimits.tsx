import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { UsageLimitsReport } from "@meshrouter/contracts/providerUsageLimits";
import type { TimestampFormat } from "@meshrouter/contracts/settings";
import { PROVIDER_DISPLAY_NAMES } from "@meshrouter/contracts/model";
import type { LimitAccount } from "@meshrouter/shared/usageLimits";
import { limitsNotice } from "@meshrouter/shared/usageLimitsCopy";
import { mSource, msg, T, useMessages, plural, part } from "gt-react";
import { GaugeIcon } from "lucide-react";

import type { MessageResolver } from "../../i18n/messages";
import { ensureLocalApi } from "../../localApi";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { providerClients } from "../settings/providerDriverMeta";
import { accountLimitSections } from "../usage/accountLimits";
import { LimitWindowBlock } from "../usage/AccountLimitViews";
import { ResetCredits } from "../usage/UsageLimits";
import { ComposerBanner } from "./ComposerBanner";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

type ReportAccount = UsageLimitsReport["accounts"][number];

/** The report's account as every other place of limits reads it. */
function limitAccount(account: ReportAccount): LimitAccount {
  const own = account.displayName?.trim();
  const named = own && own.toLowerCase() !== PROVIDER_DISPLAY_NAMES[account.driver]?.toLowerCase();
  // Without an address, a second instance is told apart by its id and a hub account by its file.
  const fallback = !account.instanceId
    ? account.label.split(" · ").at(-1)!
    : String(account.instanceId) !== String(account.driver)
      ? String(account.instanceId)
      : null;
  return {
    key: account.id,
    driver: account.driver,
    displayName: named ? own : account.email ? null : fallback,
    email: account.email,
    plan: account.plan,
    accentColor: account.accentColor,
    environments: [],
    sourceLabel: account.sourceLabel ?? null,
    redeem: null,
    limits: account.limits,
  };
}

/** The report's accounts in the order and with the names the Usage page gives them. */
function reportRows(report: UsageLimitsReport, now: number) {
  const byKey = new Map(report.accounts.map((account) => [account.id, account]));
  return accountLimitSections(report.accounts.map(limitAccount), now).flatMap((section) =>
    section.accounts.map((row) => ({ row, account: byKey.get(row.key)! })),
  );
}

/** The account's name first, then its provider and plan. */
function AccountSummary({ row, account }: ReturnType<typeof reportRows>[number]) {
  const driver = providerClients.get(account.driver)?.label ?? String(account.driver);
  const rest = [row.name.toLowerCase() === driver.toLowerCase() ? null : driver, account.plan]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <span dir="auto" className="font-medium text-foreground">
        {row.name}
      </span>
      {rest ? ` · ${rest}` : null}
    </>
  );
}

export function usageLimitsBannerItem(
  id: string,
  report: UsageLimitsReport,
  environmentId: EnvironmentId,
  onDismiss: () => void,
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  const rows = reportRows(report, Date.parse(report.createdAt));
  const single = rows.length === 1 ? rows[0] : undefined;
  const summary = single ? (
    <AccountSummary {...single} />
  ) : (
    resolve(
      msg`${plural(
        { count: report.accounts.length },
        {
          one: part`${{ count: report.accounts.length }} account`,
          other: part`${{ count: report.accounts.length }} accounts`,
        },
      )}`,
    )
  );
  return {
    id,
    variant: "info",
    icon: <GaugeIcon />,
    title: resolve(msg("Usage limits")),
    description: summary,
    dismissLabel: resolve(msg("Dismiss usage limits")),
    onDismiss,
    children: <UsageLimitsBannerBody report={report} environmentId={environmentId} />,
  };
}

export function modelFallbackBannerItem(
  {
    fallbackModelName,
    defaultProviderName,
    defaultModelName,
    resetsAt,
    timestampFormat,
    onUseDefault,
    onDismiss,
  }: {
    readonly fallbackModelName: string;
    readonly defaultProviderName: string;
    readonly defaultModelName: string;
    readonly resetsAt: string | null;
    readonly timestampFormat: TimestampFormat;
    readonly onUseDefault: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  return {
    id: "fallback-model",
    variant: "info",
    icon: <GaugeIcon />,
    title: resolve(msg`Using ${{ model: fallbackModelName }}`),
    description: resetsAt
      ? resolve(
          msg`${{ provider: defaultProviderName }} is out of usage · resets ${{
            time: formatUpcomingTimestamp(
              resetsAt,
              timestampFormat,
              Date.now(),
              undefined,
              resolve,
            ),
          }}`,
        )
      : resolve(msg`${{ provider: defaultProviderName }} is out of usage`),
    actions: (
      <Button size="xs" variant="ghost" onClick={onUseDefault}>
        {resolve(msg`Use ${{ model: defaultModelName }}`)}
      </Button>
    ),
    dismissLabel: resolve(msg("Dismiss fallback model notice")),
    onDismiss,
  };
}

function UsageLimitsBannerBody({
  report,
  environmentId,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
}) {
  const messages = useMessages();
  const now = Date.parse(report.createdAt);
  return (
    <ComposerBanner.Scroll>
      <ComposerBanner.Body className="@container flex flex-col gap-3 pt-1 pb-1.5 pe-2">
        {reportRows(report, now).map(({ row, account }) => {
          const resetCreditInput =
            account.resetCreditInput ??
            (account.instanceId ? { instanceId: account.instanceId } : undefined);
          const notice = limitsNotice(account.limits, messages);
          const externalUsage = account.limits.externalUsage;
          return (
            <div key={account.id} className="flex min-w-0 flex-col gap-1">
              {report.accounts.length > 1 ? (
                <span className="truncate text-xs text-muted-foreground">
                  <AccountSummary row={row} account={account} />
                </span>
              ) : null}
              {notice ? (
                <span className="text-xs text-muted-foreground">{notice}</span>
              ) : (
                <div className="grid gap-x-6 gap-y-2 @md:grid-cols-2">
                  {row.windows.map((window) => (
                    <LimitWindowBlock key={window.id} compact window={window} now={now} />
                  ))}
                </div>
              )}
              {externalUsage ? (
                <Button
                  size="sm"
                  variant="link"
                  className="self-start"
                  onClick={() => void ensureLocalApi().shell.openExternal(externalUsage.url)}
                >
                  <T>Manage usage</T>
                </Button>
              ) : null}
              {resetCreditInput && account.limits.resetCredits ? (
                <ResetCredits
                  environmentId={environmentId}
                  input={resetCreditInput}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              ) : null}
            </div>
          );
        })}
        {report.notices.map((notice) => (
          <span key={notice} className="text-xs text-muted-foreground">
            {notice}
          </span>
        ))}
      </ComposerBanner.Body>
    </ComposerBanner.Scroll>
  );
}
