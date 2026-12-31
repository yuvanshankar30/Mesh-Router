import { useAtomValue } from "@effect/atom-react";
import { environmentIdsKey, refreshUsageLimits } from "@meshrouter/client-runtime/state/usage";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useAtomCommand } from "../../state/use-atom-command";
import { cn } from "../../lib/utils";
import { type AccountLimitWindow, tightestAccountWindow } from "../usage/accountLimits";
import {
  AccountLimitCompactList,
  useAccountLimitSections,
  useLimitWords,
} from "../usage/AccountLimitViews";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuButton } from "../ui/sidebar";
import { limitsAreOld, limitsRefreshSchedule } from "./SidebarUsageRing.logic";

const REFRESH_MS = 5 * 60_000;
/** Under the timer's period, so limits read at the last tick are old at this one. */
const OLD_MS = 4 * 60_000;
/** A page that has just connected has its chats to load; the last known limits show meanwhile. */
const SETTLE_MS = 20_000;
const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Reads the computers' account limits again when they are old, while the page shows. */
function useLimitRefresh() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const connected = [...presentations]
    .filter(
      ([, presentation]) =>
        presentation.connection.phase === "connected" && presentation.serverConfig !== null,
    )
    .map(([environmentId]) => environmentId);
  const connectedKey = environmentIdsKey(connected);
  const refreshLimits = useStableCallback((opened: boolean) => {
    if (document.visibilityState !== "visible") return;
    const at = Date.now();
    const old = connected.filter((environmentId) => {
      const config = presentations.get(environmentId)?.serverConfig;
      return limitsAreOld(config?.providers ?? [], at, OLD_MS, config?.usageLimitSources);
    });
    void Promise.allSettled(
      old.map((environmentId) =>
        refreshUsageLimits(
          environmentId,
          () =>
            refreshProviders({
              environmentId,
              input: { limitsOnly: true, ...(opened ? { fresh: false } : {}) },
            }),
          true,
          !opened,
        ),
      ),
    );
  });
  const schedule = useRef<ReturnType<typeof limitsRefreshSchedule> | null>(null);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- polls the computers' limits on a timer
  useEffect(() => {
    const started = limitsRefreshSchedule(() => refreshLimits(false), SETTLE_MS, REFRESH_MS);
    schedule.current = started;
    return started.stop;
  }, [refreshLimits]);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- a computer that connects later is read then
  useEffect(() => {
    if (connectedKey !== "") schedule.current?.connectionsChanged();
  }, [connectedKey]);
  return refreshLimits;
}

const TONE_CLASS = {
  neutral: "text-sidebar-foreground",
  warning: "text-warning",
  error: "text-error",
} as const;

/** The ring fills as the allowance is used, so a nearly spent account is easy to see. */
function Ring({ window }: { window: AccountLimitWindow | null }) {
  const used = window?.remaining == null ? 0 : 100 - window.remaining;
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-5 -rotate-90">
      <circle
        cx="10"
        cy="10"
        r={RADIUS}
        fill="none"
        strokeWidth="2.5"
        className="stroke-sidebar-foreground/20"
      />
      {used <= 0 ? null : (
        <circle
          cx="10"
          cy="10"
          r={RADIUS}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={`${(CIRCUMFERENCE * used) / 100} ${CIRCUMFERENCE}`}
          // On the arc itself: the sidebar button recolors its direct icons.
          className={cn("stroke-current", window && TONE_CLASS[window.tone])}
        />
      )}
    </svg>
  );
}

/** The account closest to a limit, as a ring; pressing it lists every account. */
export function SidebarUsageRing({ onOpenUsage }: { onOpenUsage: () => void }) {
  const gt = useGT();
  const { sections, now } = useAccountLimitSections();
  const words = useLimitWords();
  const refreshLimits = useLimitRefresh();
  const tightest = tightestAccountWindow(sections);
  const [open, setOpen] = useState(false);
  const label =
    tightest === null
      ? gt`Usage`
      : `${tightest.row.name}, ${tightest.window.label}, ${words(tightest.window, now).value}`;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) refreshLimits(true);
      }}
    >
      <PopoverTrigger
        render={<SidebarMenuButton size="icon" className="shrink-0" aria-label={label} />}
      >
        <Ring window={tightest?.window ?? null} />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" padding="none" className="w-80">
        <div className="flex max-h-[min(440px,var(--available-height))] flex-col">
          <div className="min-h-0 overflow-y-auto overscroll-contain px-3 py-3">
            {sections.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>No account limits yet.</T>
              </p>
            ) : (
              <AccountLimitCompactList sections={sections} now={now} />
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenUsage();
            }}
            className="shrink-0 cursor-pointer border-t border-border/60 px-3 py-2 text-start text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>Open Usage</T>
          </button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
