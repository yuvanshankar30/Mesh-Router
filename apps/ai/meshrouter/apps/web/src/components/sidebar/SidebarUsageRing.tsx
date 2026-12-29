import { useAtomValue } from "@effect/atom-react";
import { environmentIdsKey, refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type UsageRing,
  usageRing,
  withReadableLimits,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useAtomCommand } from "../../state/use-atom-command";
import { cn } from "../../lib/utils";
import { providerClients } from "../settings/providerDriverMeta";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuButton } from "../ui/sidebar";
import { windowUsageSummary } from "./SidebarUsageRing.logic";

const REFRESH_MS = 5 * 60_000;
const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Every computer's account limits, read again every few minutes while the page shows. */
function useLimitPools() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [now, setNow] = useState(() => Date.now());
  const connected = [...presentations]
    .filter(
      ([, presentation]) =>
        presentation.connection.phase === "connected" && presentation.serverConfig !== null,
    )
    .map(([environmentId]) => environmentId);
  const connectedKey = environmentIdsKey(connected);
  const refreshLimits = useStableCallback(() => {
    if (document.visibilityState !== "visible") return;
    void Promise.allSettled(
      connected.map((environmentId) =>
        refreshUsageLimits(
          environmentId,
          () => refreshProviders({ environmentId, input: { limitsOnly: true, fresh: false } }),
          true,
        ),
      ),
    ).then(() => setNow(Date.now()));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the computers' limits on a timer
  useEffect(() => {
    if (connectedKey === "") return;
    refreshLimits();
    const timer = setInterval(refreshLimits, REFRESH_MS);
    return () => clearInterval(timer);
  }, [connectedKey, refreshLimits]);
  return {
    pools: collectLimitPools(collectLimitAccounts(withReadableLimits(presentations)), now),
    now,
  };
}

const usedClassName = (usedPercent: number) =>
  usedPercent >= 95 ? "text-error" : usedPercent >= 80 ? "text-warning" : "text-info";

function Ring({ ring }: { ring: UsageRing | null }) {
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
      {ring === null || ring.usedPercent <= 0 ? null : (
        <circle
          cx="10"
          cy="10"
          r={RADIUS}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={`${(CIRCUMFERENCE * ring.usedPercent) / 100} ${CIRCUMFERENCE}`}
          className={cn("stroke-current", usedClassName(ring.usedPercent))}
        />
      )}
    </svg>
  );
}

/** How much of the account limits is used, as a ring; pressing it lists every provider. */
export function SidebarUsageRing({ onOpenUsage }: { onOpenUsage: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { pools, now } = useLimitPools();
  const ring = usageRing(pools);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <SidebarMenuButton
            size="icon"
            aria-label={
              ring === null ? gt`Usage` : gt`Usage, ${{ percent: ring.usedPercent }}% used`
            }
          />
        }
      >
        <Ring ring={ring} />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" className="w-64">
        <div className="flex flex-col gap-3 text-sm">
          {ring === null ? (
            <p className="text-muted-foreground">
              <T>No account limits yet.</T>
            </p>
          ) : null}
          {pools
            .filter((pool) => pool.windows.length > 0)
            .map((pool) => (
              <div key={pool.driver} className="flex flex-col gap-1.5">
                <span className="font-medium">
                  {providerClients.get(pool.driver)?.label ?? pool.driver}
                </span>
                {displayLimitWindows(pool).map((window) => {
                  const summary = windowUsageSummary(window);
                  const resetsIn =
                    summary.resetWindow === null
                      ? null
                      : formatResetsIn(summary.resetWindow, now, m);
                  return (
                    <div key={`${window.kind}:${window.id}`} className="flex flex-col gap-1">
                      <span className="flex justify-between gap-2 text-xs text-muted-foreground">
                        <span className="min-w-0 truncate">{window.label}</span>
                        <span className="tabular-nums">
                          {gt`${{ used: window.usedPercent }}% used`}
                        </span>
                      </span>
                      <span className="h-1 overflow-hidden rounded-full bg-foreground/10">
                        <span
                          className={cn(
                            "block h-full rounded-full bg-current",
                            usedClassName(window.usedPercent),
                          )}
                          style={{ width: `${window.usedPercent}%` }}
                        />
                      </span>
                      {resetsIn === null && summary.out === 0 ? null : (
                        <span className="flex justify-between gap-2 text-[11px] text-muted-foreground">
                          {resetsIn === null ? null : <span>{resetsIn}</span>}
                          {summary.out > 0 ? (
                            <span>
                              {gt`${{ out: summary.out }} of ${{ total: summary.total }} accounts out`}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenUsage();
            }}
            className="cursor-pointer text-start text-xs text-muted-foreground hover:text-foreground"
          >
            <T>Open Usage</T>
          </button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
