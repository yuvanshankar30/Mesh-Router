import type { RunFolds } from "@meshrouter/client-runtime/work-log/run-folds";
import type { MessageId, RunId, RunAttemptId } from "@meshrouter/contracts/baseSchemas";

export interface TimelineRunObservation {
  readonly threadKey: string | null;
  readonly hydrated: boolean;
  readonly runId: RunId | null;
}

export function observeTimelineRun(
  previous: TimelineRunObservation | null,
  input: TimelineRunObservation & {
    readonly queued: boolean;
    readonly messageId: MessageId | null;
  },
): { observation: TimelineRunObservation; anchorMessageId: MessageId | null } {
  const observation = {
    threadKey: input.threadKey,
    hydrated: input.hydrated,
    runId: input.queued ? null : input.runId,
  };
  if (previous?.threadKey !== input.threadKey || !previous.hydrated) {
    return { observation, anchorMessageId: null };
  }
  if (
    !input.hydrated ||
    input.runId === null ||
    input.queued ||
    previous.runId === input.runId ||
    input.messageId === null
  ) {
    return { observation: previous, anchorMessageId: null };
  }
  return { observation, anchorMessageId: input.messageId };
}

// Match the titlebar fade inset so draft promotion preserves the first row's position.
export const CHAT_TIMELINE_ANCHOR_OFFSET = 24;

export type TimelineScrollMode = "following-end" | "anchoring-new-turn" | "free-scrolling";

interface TimelineListMeasurementState {
  readonly data: readonly unknown[];
  readonly scroll: number;
  readonly scrollLength: number;
  readonly positionAtIndex: (index: number) => number | undefined;
  readonly sizeAtIndex: (index: number) => number | undefined;
}

function getRowBottom(state: TimelineListMeasurementState, index: number): number | null {
  const top = state.positionAtIndex(index);
  const height = state.sizeAtIndex(index);
  if (
    typeof top !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(top) ||
    !Number.isFinite(height)
  ) {
    return null;
  }

  return top + Math.max(1, height);
}

/**
 * The list's own content length includes the composer inset spacer, so this
 * measures from the last row instead. Unknown row positions or an unmeasured
 * viewport counts as fitting.
 */
export function timelineContentOverflowsViewport(
  state: TimelineListMeasurementState | undefined,
  input: { readonly composerInset: number; readonly anchorOffset: number },
): boolean {
  if (!state || !state.data || state.data.length === 0) {
    return false;
  }
  const scrollLength = state.scrollLength;
  if (typeof scrollLength !== "number" || !Number.isFinite(scrollLength) || scrollLength <= 0) {
    return false;
  }
  const lastIndex = state.data.length - 1;
  // Overflow can use an unmeasured tail's lower bound.
  const lastTop = state.positionAtIndex(lastIndex);
  const lastBottom =
    getRowBottom(state, lastIndex) ??
    (typeof lastTop === "number" && Number.isFinite(lastTop) ? lastTop + 1 : null);
  if (lastBottom === null) {
    return false;
  }
  const visibleScrollLength = Math.max(0, scrollLength - input.composerInset - input.anchorOffset);
  return lastBottom > visibleScrollLength;
}

export interface RememberedTimelinePosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
  readonly atEnd: boolean;
  /** Where the row sits in the thread, for a history that no longer or not yet holds it. */
  readonly ordinal?: number | undefined;
  readonly disclosures?: {
    readonly runs: RunFolds;
    readonly workGroups: ReadonlySet<string>;
    readonly attempts: ReadonlySet<RunAttemptId>;
    readonly workGroupState: {
      scrollPositions: Map<string, { readonly entryId: string; readonly offset: number }>;
      expandedEntries: Set<string>;
    };
  };
}

const SAVED_POSITIONS_KEY = "meshrouter:timeline-positions";
// What a restart of the Mac app may take. An older save is from a restart that did not happen.
const SAVED_POSITIONS_MS = 5 * 60_000;

/** Reads once what saveTimelinePositions left for this load. */
function takeSavedPositions(): Array<[string, RememberedTimelinePosition]> {
  for (const name of ["sessionStorage", "localStorage"] as const) {
    try {
      const text = window[name].getItem(SAVED_POSITIONS_KEY);
      if (text === null) continue;
      window[name].removeItem(SAVED_POSITIONS_KEY);
      const { at, positions } = JSON.parse(text, (_key, value) =>
        Array.isArray(value?.set)
          ? new Set(value.set)
          : Array.isArray(value?.map)
            ? new Map(value.map)
            : value,
      );
      if (Date.now() - at < SAVED_POSITIONS_MS) return positions;
    } catch {
      // Without storage, threads open at their end as usual.
    }
  }
  return [];
}

const rememberedTimelinePositions = new Map<string, RememberedTimelinePosition>(
  takeSavedPositions(),
);

/** Keeps the reading positions and the opened rows over a reload the app does by itself. */
export function saveTimelinePositions(storage: Storage): void {
  const saved = { at: Date.now(), positions: [...rememberedTimelinePositions] };
  try {
    storage.setItem(
      SAVED_POSITIONS_KEY,
      JSON.stringify(saved, (_key, value) =>
        value instanceof Set
          ? { set: [...value] }
          : value instanceof Map
            ? { map: [...value] }
            : value,
      ),
    );
  } catch {
    // The reload matters more than the position.
  }
}

export function readTimelinePosition(threadKey: string) {
  return rememberedTimelinePositions.get(threadKey);
}

export function rememberTimelinePosition(
  threadKey: string,
  position: RememberedTimelinePosition,
  liveFollowEnabled: boolean,
) {
  rememberedTimelinePositions.delete(threadKey);
  rememberedTimelinePositions.set(threadKey, {
    ...position,
    atEnd: liveFollowEnabled || position.atEnd,
  });
  if (rememberedTimelinePositions.size > 100) {
    const oldest = rememberedTimelinePositions.keys().next().value;
    if (oldest !== undefined) rememberedTimelinePositions.delete(oldest);
  }
}
