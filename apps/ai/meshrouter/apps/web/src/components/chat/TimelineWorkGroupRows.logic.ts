import { toServerClock } from "@meshrouter/client-runtime/clock";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@meshrouter/shared/orchestrationTimingCopy";
import type { M } from "gt-react";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, Date.now()) - startedAtMs, m);
}
