import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshots,
} from "@meshrouter/contracts/providerUsageLimits";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { type LimitPace, paceOf, paceRemainingPercent } from "@meshrouter/shared/usageLimits";
import { limitsNotice } from "@meshrouter/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { ContextWindowSnapshot } from "@meshrouter/client-runtime/state/context-window";
import { resolveProvidersForCwd } from "@meshrouter/client-runtime/providerSkills";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import {
  type AccountLimitRow,
  accountLimitSections,
  type AccountLimitWindow,
  limitWindows,
  tightestAccountWindow,
} from "../usage/accountLimits";
import {
  LIMIT_TEXT_TONE,
  LimitWindowBlock,
  useLimitClock,
  useLimitWords,
} from "../usage/AccountLimitViews";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_CHEVRON_CLASS } from "./threadDetailsPanelStyles";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { resolveThreadDetailsLimits, resolveThreadHttpQuotas } from "./ThreadDetailsUsage.logic";
import { OLD_KEY } from "@meshrouter/contracts/legacyNames";

const LegacyCollapsedLimitGroups = Schema.Array(Schema.String);
const isLegacyCollapsed = Schema.is(LegacyCollapsedLimitGroups);
const CollapsedLimitGroups = Schema.Union([
  LegacyCollapsedLimitGroups,
  Schema.Record(Schema.String, Schema.Boolean),
]);

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
}

export type UsageTone = "error" | "warning" | null;

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

type CardRow = Pick<AccountLimitRow, "key" | "name" | "windows"> & {
  /** Absent for a quota source. */
  readonly account?: AccountLimitRow["account"];
};

interface CardGroup {
  readonly key: string;
  readonly driver: ServerProvider["driver"] | undefined;
  readonly label: string;
  readonly accountLabel?: string;
  /** Behind a hub every account is named; the chat's own is named by the header. */
  readonly named: boolean;
  readonly rows: ReadonlyArray<CardRow>;
}

/** The chat's own account, as the same block every other place shows. */
function ownAccountSections(
  provider: ServerProvider,
  limits: ServerProviderUsageLimits,
  now: number,
) {
  return accountLimitSections(
    [
      {
        key: provider.instanceId,
        driver: provider.driver,
        displayName: provider.displayName?.trim() || null,
        email: provider.auth.email,
        plan: provider.auth.label,
        accentColor: provider.accentColor,
        environments: [],
        sourceLabel: null,
        redeem: null,
        limits,
      },
    ],
    now,
  );
}

export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  model,
  sources,
  cwd,
}: Omit<ThreadDetailsUsageInput, "contextWindow"> & {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const limitsRef = useRef<HTMLDivElement>(null);
  const now = useLimitClock();
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);

  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
  const notice = limits && limitsNotice(limits, m);
  const sections =
    resolved?.kind === "pool"
      ? resolved.sections
      : provider && limits && !notice
        ? ownAccountSections(provider, limits, now)
        : [];
  const providerLabel = (driver: ServerProvider["driver"] | undefined) =>
    driver ? (providerClients.get(driver)?.label ?? driver) : gt`Usage limits`;
  const groups: ReadonlyArray<CardGroup> = [
    ...sections.map((section) => ({
      key: JSON.stringify([section.driver, null]),
      driver: section.driver,
      label:
        (resolved?.kind !== "pool" && provider?.displayName?.trim()) ||
        providerLabel(section.driver),
      named: resolved?.kind === "pool",
      rows: section.accounts,
    })),
    // The windows one quota account reports stay in one block.
    ...Object.entries(Arr.groupBy(quotas, (quota) => quota.accountLabel)).map(
      ([accountLabel, group]) => ({
        key: JSON.stringify([provider?.driver, accountLabel]),
        driver: provider?.driver,
        label: provider?.displayName?.trim() || providerLabel(provider?.driver),
        accountLabel,
        named: false,
        rows: [
          {
            key: accountLabel,
            name: accountLabel,
            windows: limitWindows(
              null,
              group.map((quota) => ({ ...quota.window, id: quota.key })),
            ),
          },
        ],
      }),
    ),
  ];
  const [saved, setCollapsed] = useLocalStorage(
    `${OLD_KEY}:thread-details:collapsed-limits:${JSON.stringify([environmentId, providerInstanceId])}`,
    {},
    CollapsedLimitGroups,
  );
  function collapsedGroups(value: typeof saved) {
    if (!isLegacyCollapsed(value)) return value;
    // The old array implicitly marked every other visible group as open.
    return Object.fromEntries([
      ...groups.map(({ key }) => [key, false] as const),
      ...value.map((key) => [key, true] as const),
    ]);
  }
  const collapsed = collapsedGroups(saved);
  if (!resolved && quotas.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-usage-heading"
      title={gt`Usage limits`}
      showHeading={false}
      data-thread-details-compact-rows={
        limits?.needsUsageAccess || groups.length === 0 ? true : undefined
      }
    >
      <div
        ref={limitsRef}
        className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 gap-y-1 text-xs"
      >
        {limits?.needsUsageAccess && providerInstanceId !== null ? (
          <UsageAccessRow
            environmentId={environmentId}
            instanceId={providerInstanceId}
            providers={providers}
          />
        ) : notice && quotas.length === 0 ? (
          <UsageRow
            label={gt({ context: "usage limits row label" })`Limits`}
            fill={null}
            tone={null}
            value={gt`Unavailable`}
            description={[notice]}
            tooltip={<span className="text-foreground">{notice}</span>}
            opensUsage
          />
        ) : null}
        {groups.map((group) => (
          <LimitGroup
            key={group.key}
            group={group}
            now={now}
            anchor={limitsRef}
            // A long list starts closed; its header still names the account closest to a limit.
            open={!(collapsed[group.key] ?? group.rows.length > 3)}
            onOpenChange={(open) =>
              setCollapsed((current) => ({ ...collapsedGroups(current), [group.key]: !open }))
            }
          />
        ))}
      </div>
    </ThreadDetailsSection>
  );
}

/** The window the closed header shows: the tightest 5-hour or weekly one, else the first. */
function headlineWindow(group: CardGroup) {
  const tightest = tightestAccountWindow([
    {
      driver: group.rows[0]!.account?.driver ?? group.driver!,
      label: group.label,
      accounts: group.rows as ReadonlyArray<AccountLimitRow>,
    },
  ]);
  if (tightest) return tightest;
  const row = group.rows[0];
  const window = row?.windows.find((entry) => entry.remaining !== null);
  return row && window ? { row, window } : null;
}

function LimitGroup({
  group,
  now,
  anchor,
  open,
  onOpenChange,
}: {
  readonly group: CardGroup;
  readonly now: number;
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const words = useLimitWords();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const { driver, label, accountLabel, rows, named } = group;
  const count = rows.length;
  const headline = headlineWindow(group);
  const percent = headline && words(headline.window, now).percent;
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="col-span-3 min-w-0">
      <CollapsibleTrigger render={<ThreadDetailsControl />} className="group/limits">
        {driver ? (
          <ProviderInstanceIcon driverKind={driver} displayName={label} iconClassName="size-4" />
        ) : null}
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate">{label}</span>
          {accountLabel ? (
            <span className="truncate text-xs font-normal text-muted-foreground">
              {accountLabel}
            </span>
          ) : null}
          {count > 1 ? (
            <span className="hidden truncate text-xs font-normal text-muted-foreground group-aria-expanded/limits:inline">
              {m(
                msg`${plural(
                  { count },
                  {
                    one: part`${{ count }} account`,
                    other: part`${{ count }} accounts`,
                  },
                )}`,
              )}
            </span>
          ) : null}
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-2">
          {headline && percent !== null ? (
            <span className="flex items-center gap-1.5 text-xs font-normal group-aria-expanded/limits:hidden">
              <span className="max-w-32 truncate text-muted-foreground">
                {named ? `${headline.row.name} · ${headline.window.label}` : headline.window.label}
              </span>
              <span
                className={cn("font-medium tabular-nums", LIMIT_TEXT_TONE[headline.window.tone])}
              >
                {percent}%
              </span>
              <span className="sr-only">
                {showUsed
                  ? gt({ context: "consumed usage" })`Used`
                  : gt({ context: "remaining usage" })`Left`}
              </span>
            </span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              THREAD_DETAILS_PANEL_CHEVRON_CLASS,
              "-rotate-90 transition-transform group-aria-expanded/limits:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/limits:rotate-90",
            )}
          />
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="mx-px flex flex-col gap-1 pt-0.5">
          {rows.map((row) => (
            <LimitAccount key={row.key} row={row} named={named} now={now} anchor={anchor} />
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** One account's windows. It opens the Usage page; its tooltip has the exact times. */
function LimitAccount({
  row,
  named,
  now,
  anchor,
}: {
  readonly row: CardRow;
  readonly named: boolean;
  readonly now: number;
  readonly anchor: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const words = useLimitWords();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const source =
    !named || !row.account
      ? null
      : row.account.environments.length > 0
        ? gt`Signed-in accounts`
        : row.account.sourceLabel;
  const timing = (window: AccountLimitWindow) => {
    const reported = window.source;
    if (!reported) return "";
    const pace = paceOf(reported, now);
    const timeLeft = paceRemainingPercent(reported, now);
    return [
      pace && timeLeft !== null
        ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
        : null,
      reported.resetsAt && Date.parse(reported.resetsAt) > now
        ? formatUpcomingTimestamp(reported.resetsAt, timestampFormat, now, undefined, m)
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const spoken = row.windows.map((window) => {
    const { value, reset, percent } = words(window, now);
    const reading = percent === null ? value : gt`${{ label: window.label }}: ${{ value }}`;
    return [reading, reset].filter(Boolean).join(", ");
  });
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            data-account-row
            // A description is only read on focus, so NVDA browse mode would skip these details.
            aria-label={[...(named ? [row.name] : []), ...spoken].join(". ")}
            className="flex min-w-0 flex-col gap-1 rounded-md px-2.5 py-1 text-foreground outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] dark:data-popup-open:bg-white/[0.08]"
          />
        }
      >
        {named ? (
          <span dir="auto" className="truncate font-medium">
            {row.name}
          </span>
        ) : null}
        {row.windows.map((window) => (
          <LimitWindowBlock key={window.id} compact window={window} now={now} />
        ))}
      </TooltipTrigger>
      <TooltipPopup anchor={anchor} side="left" sideOffset={16} describesTrigger={false}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">
          <span className="text-foreground">{row.name}</span>
          {row.windows.map((window) => {
            const text = timing(window);
            return text ? <span key={window.id}>{`${window.label}: ${text}`}</span> : null;
          })}
          {source ? <span>{gt`From ${{ sources: source }}`}</span> : null}
          <span>{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

/** Limits that need MeshRouter to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  return (
    <>
      <div className="col-span-3 grid h-6 grid-cols-subgrid items-center px-2.5">
        <span className="text-muted-foreground">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <span className="col-span-2 text-end">
          {canAnswer ? (
            <Button size="micro" variant="outline" onClick={() => setOpen(true)}>
              {gt({ context: "allow reading an agent's usage limits" })`Set up`}
            </Button>
          ) : (
            <span className="text-muted-foreground">{gt`Unavailable`}</span>
          )}
        </span>
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

/** The thread's context window. The bar fills as context is used; the tick marks auto-compaction. */
export function ThreadDetailsContext({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage.autoCompactThreshold ?? null;
  const { inputTokens = null, cachedInputTokens = null, outputTokens = null } = usage;
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, locale);
  // NVDA splits browse mode lines at 100 characters, so the spoken details stay shorter than the tooltip.
  const description = [
    maxTokens !== null
      ? gt`${{ used: usedTokens }} of ${{ max: formatContextWindowTokens(maxTokens, locale) }} tokens`
      : null,
    inputTokens !== null
      ? gt`Input: ${{ tokens: formatContextWindowTokens(inputTokens, locale) }}`
      : null,
    inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > 0
      ? gt({
          context: "input tokens read from the cache",
        })`Cached: ${{ tokens: formatContextWindowTokens(cachedInputTokens, locale) }}`
      : null,
    outputTokens !== null
      ? gt`Output: ${{ tokens: formatContextWindowTokens(outputTokens, locale) }}`
      : null,
    threshold !== null && threshold > 0
      ? gt({
          context: "token count at which the context is compacted automatically",
        })`Compacts at ${{ tokens: formatContextWindowTokens(threshold, locale) }}`
      : null,
  ].filter((detail) => detail !== null);
  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt`Context window`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt({ context: "context window row label" })`Context`}
          fill={used}
          tone={used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null}
          tick={tick}
          muted
          value={
            maxTokens !== null
              ? `${usedTokens} / ${formatContextWindowTokens(maxTokens, locale)}`
              : usedTokens
          }
          ariaValue={used !== null ? gt`${{ used }}% used` : gt`${{ usedTokens }} tokens used`}
          description={description}
          tooltip={
            <>
              <span className="text-foreground">
                {used !== null
                  ? gt`Context: ${{ used }}% used`
                  : gt`Context: ${{ usedTokens }} tokens used`}
              </span>
              {maxTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt`${{ used: usage.usedTokens.toLocaleString(locale) }} of ${{ max: maxTokens.toLocaleString(locale) }} tokens`}
                </span>
              ) : null}
              {inputTokens !== null ? (
                <span className="text-muted-foreground">
                  {cachedInputTokens !== null && cachedInputTokens > 0
                    ? gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}, ${{ cached: cachedInputTokens.toLocaleString(locale) }} cached`
                    : gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}`}
                </span>
              ) : null}
              {outputTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt`Output: ${{ tokens: outputTokens.toLocaleString(locale) }}`}
                </span>
              ) : null}
              {threshold !== null && threshold > 0 ? (
                <span className="text-muted-foreground">
                  {formatContextWindowCompactionMessage(threshold, m, locale)}
                </span>
              ) : null}
            </>
          }
        />
      </div>
    </ThreadDetailsSection>
  );
}

/** One label, hairline, and value row; the whole row opens the details tooltip. With `opensUsage` it links to the usage page. */
export function UsageRow({
  label,
  fill,
  tone,
  tick = null,
  value,
  ariaValue = value,
  description = [],
  tooltip,
  muted = false,
  opensUsage = false,
}: {
  readonly label: string;
  /** Bar fill from 0 to 100. Null hides the bar. */
  readonly fill: number | null;
  readonly tone: UsageTone;
  /** A marker on the bar, from 0 to 100. */
  readonly tick?: number | null;
  readonly value: string;
  readonly ariaValue?: string;
  /** Tooltip details a screen reader reads after the value, as part of the row's name. */
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly muted?: boolean;
  readonly opensUsage?: boolean;
}) {
  const gt = useGT();
  // A description is only read on focus, so NVDA browse mode would skip these details.
  const rowProps = {
    "aria-label": [gt`${{ label }}: ${{ value: ariaValue }}`, ...description].join(". "),
    className: cn(
      "col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
      opensUsage
        ? "group cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.12]"
        : "cursor-default",
    ),
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          opensUsage ? (
            <Link to="/usage" onClick={openUsageLimits} {...rowProps} />
          ) : (
            // Without a role, NVDA browse mode ignores the label and reads the visible text.
            <div role="img" tabIndex={0} {...rowProps} />
          )
        }
      >
        <span className="max-w-28 truncate text-muted-foreground group-hover:text-foreground">
          {label}
        </span>
        {fill !== null ? (
          <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
            {fill > 0 ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  "forced-colors:bg-[Highlight]",
                  tone === "error"
                    ? "bg-error"
                    : tone === "warning"
                      ? "bg-warning"
                      : muted
                        ? "bg-muted-foreground"
                        : "bg-foreground/80",
                )}
                style={{ width: `max(${fill}%, 6px)` }}
              />
            ) : null}
            {tick !== null ? (
              <span
                aria-hidden
                className="absolute -top-[3px] h-[9px] w-px -translate-x-1/2 bg-foreground/75"
                style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            // Text-only rows span the bar column so they never widen the shared value column.
            "text-end font-medium whitespace-nowrap tabular-nums",
            fill === null && "col-span-2",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : fill === null
                  ? "text-muted-foreground"
                  : "text-foreground/80",
          )}
        >
          {value}
        </span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16} describesTrigger={description.length === 0}>
        <div className="flex flex-col gap-0.5">
          {tooltip}
          {opensUsage ? <span className="text-muted-foreground">{gt`Open usage`}</span> : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
