import {
  CHATGPT_USAGE_URL,
  collectAccountsWithoutLimits,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  type LimitPool,
  withReadableLimits,
} from "@meshrouter/shared/usageLimits";
import { T, useGT, useMessages } from "gt-react";
import { AlertTriangleIcon, ExternalLinkIcon, InfoIcon } from "lucide-react";

import { ensureLocalApi } from "../../localApi";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Skeleton } from "../ui/skeleton";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { accountLimitSections, type AccountLimitSection, limitWindows } from "./accountLimits";
import { AccountLimitTable, type LimitTableRow } from "./AccountLimitViews";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@meshrouter/shared/usageLimitsCopy";

type LimitPresentations = Parameters<typeof collectLimitAccounts>[0];

type ExternalUsageLink = ReturnType<typeof collectExternalUsageLinks>[number];

function ExternalUsageMessage({ link }: { readonly link: ExternalUsageLink }) {
  return link.url === CHATGPT_USAGE_URL ? (
    <T>
      MeshRouter cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a
      Codex CLI subscription login to see limits here.
    </T>
  ) : (
    (link.message ?? null)
  );
}

function ManageUsageButton({ link }: { readonly link: ExternalUsageLink }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

/** A provider that already has limit bars keeps its external usage note behind an info button. */
function ExternalUsageInfo({ link }: { readonly link: ExternalUsageLink }) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={<Button size="icon-micro" variant="ghost-muted" aria-label={link.label} />}
      >
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        width="md"
        padding="compact"
        aria-label={link.label}
      >
        <div className="flex flex-col items-start gap-1.5 text-xs">
          <p className="text-foreground">
            <ExternalUsageMessage link={link} />
          </p>
          <p className="break-words text-muted-foreground">{link.accounts.join(", ")}</p>
          <span className="-ms-2">
            <ManageUsageButton link={link} />
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function ProviderSection({
  section,
  pool,
  now,
  presentations,
  links,
}: {
  readonly section: AccountLimitSection;
  /** Cursor names its windows after what else the provider's accounts report. */
  readonly pool: LimitPool | undefined;
  readonly now: number;
  readonly presentations: LimitPresentations;
  readonly links: readonly ExternalUsageLink[];
}) {
  const label = providerClients.get(section.driver)?.label ?? section.label;
  const m = useMessages();
  const rows: ReadonlyArray<LimitTableRow> =
    section.driver === "cursor" && pool
      ? section.accounts.map((row) => ({
          ...row,
          windows: row.windows.map((window) => {
            const details = cursorUsageWindowDetails(window.id, pool, m);
            return {
              ...window,
              label: details?.label ?? window.label,
              description: details?.description,
            };
          }),
        }))
      : section.accounts;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h2 className="flex h-5 items-center gap-2 text-sm font-medium text-foreground">
          <ProviderInstanceIcon
            driverKind={section.driver}
            displayName={label}
            indicatorBackground="var(--background)"
            className="size-5"
            iconClassName="size-4 text-foreground/80"
          />
          {label}
        </h2>
        {links.map((link) => (
          <ExternalUsageInfo key={`${link.driver}:${link.url}`} link={link} />
        ))}
      </div>
      <AccountLimitTable rows={rows} now={now} presentations={presentations} />
    </section>
  );
}

/** The table's shape while the computers have not answered yet. */
function LimitsOutline() {
  return (
    <div aria-busy data-limits-outline className="flex flex-col gap-2">
      <Skeleton className="h-5 w-24" />
      <div className="divide-y divide-border/60 rounded-lg border border-border/60">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex h-14 items-center gap-8 px-4">
            <Skeleton className="h-4 w-28 shrink-0" />
            <Skeleton shape="pill" className="h-1.5 flex-1" />
            <Skeleton shape="pill" className="h-1.5 flex-1" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function UsageLimitsPooled({
  presentations,
  now,
  empty = "message",
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
  /** In place of limits when there are none: hidden while something else on the page says why. */
  readonly empty?: "message" | "loading" | "hidden";
}) {
  const gt = useGT();
  const m = useMessages();
  const accounts = collectLimitAccounts(presentations);
  const pools = collectLimitPools(accounts, now);
  const sections = accountLimitSections(accounts, now);
  const quotaSources = collectHttpQuotaSources(presentations);
  const withoutLimits = collectAccountsWithoutLimits(presentations);
  const notices = collectLimitNotices(withReadableLimits(presentations), m);
  const externalLinks = collectExternalUsageLinks(presentations, m);

  const unplacedLinks = externalLinks.filter(
    (link) => !sections.some((section) => section.driver === link.driver),
  );
  const nothing =
    sections.length === 0 &&
    notices.length === 0 &&
    externalLinks.length === 0 &&
    withoutLimits.length === 0 &&
    quotaSources.length === 0;
  return (
    <div className="@container/limits flex flex-col gap-6">
      {nothing && empty === "message" ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected computers reports subscription limits.</T>
        </p>
      ) : null}
      {nothing && empty === "loading" ? <LimitsOutline /> : null}
      {sections.map((section) => (
        <ProviderSection
          key={section.driver}
          section={section}
          pool={pools.find((pool) => pool.driver === section.driver)}
          now={now}
          presentations={presentations}
          links={externalLinks.filter((link) => link.driver === section.driver)}
        />
      ))}
      {quotaSources.map((source) => (
        <section key={source.key} className="flex flex-col gap-2">
          <h2 className="truncate text-sm leading-5 font-medium">{source.label}</h2>
          <AccountLimitTable
            rows={(source.quotaAccounts ?? []).map((account) => ({
              key: account.id,
              name: account.label,
              account: null,
              windows: limitWindows(null, account.windows),
            }))}
            now={now}
            presentations={presentations}
          />
        </section>
      ))}
      {unplacedLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      {withoutLimits.length > 0 && (
        <dl className="divide-y divide-border/50 text-xs">
          {withoutLimits.map(({ key, driver, accounts, reason }) => {
            const label = providerClients.get(driver)?.label ?? String(driver);
            const names = accounts.join(", ");
            return (
              <div key={key} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,2fr)_3fr] sm:gap-6">
                <dt className="flex items-start gap-2 wrap-anywhere">
                  <ProviderInstanceIcon
                    driverKind={driver}
                    displayName={label}
                    iconClassName="size-4"
                  />
                  <span>
                    {label}
                    {names !== label && <bdi className="block text-muted-foreground">{names}</bdi>}
                  </span>
                </dt>
                <dd className="wrap-anywhere text-muted-foreground">
                  {reason ?? gt`No limits reported.`}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
