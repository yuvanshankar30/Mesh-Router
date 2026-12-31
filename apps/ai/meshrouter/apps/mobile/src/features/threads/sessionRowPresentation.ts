import { toServerClock } from "@meshrouter/client-runtime/clock";
import { formatCompactRelativeTime } from "@meshrouter/client-runtime/relative-time";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
} from "@meshrouter/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@meshrouter/client-runtime/state/shell";
import {
  resolveThreadLineChanges,
  type ThreadLineChanges,
} from "@meshrouter/client-runtime/state/thread-line-changes";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@meshrouter/client-runtime/state/thread-list";
import { resolveThreadActivityTimestamp } from "@meshrouter/client-runtime/state/thread-sort";
import { msg, part, plural, select, type M } from "gt-react-native";

import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import type { ThreadListThreadItem } from "./threadList";
import { SESSION_ROW_WORDS } from "./threadRowStatusWords";

export type SessionRowGlyph =
  | "idle"
  | "done"
  | "attention"
  | "working"
  | "waiting"
  | "failed"
  | "woke"
  | "snoozed"
  | "unsent"
  | "draft"
  | "offline"
  | "pull-request";

export type SessionRowTail =
  | { readonly kind: "changes"; readonly additions: number; readonly deletions: number }
  | { readonly kind: "time"; readonly label: string };

/** A phone row's second line, `lead · place · tail`, with the glyph beside it. */
export interface SessionRowPresentation {
  /** The state in a word or two, or how long the chat has worked. Never cut. */
  readonly lead: string | null;
  readonly leadTone: "muted" | "waiting" | "failed";
  /** The parts that are cut when the line is full, each by itself. */
  readonly place: ReadonlyArray<string>;
  /** The last of several parts is the computer, the first thing to leave out of a full line. */
  readonly computerLast: boolean;
  readonly tail: SessionRowTail | null;
  readonly glyph: SessionRowGlyph | null;
  readonly accessibilityLabel: string;
}

const STATUS_GLYPH: Record<Exclude<ThreadListStatus, "ready">, SessionRowGlyph> = {
  connecting: "offline",
  reconnecting: "offline",
  offline: "offline",
  approval: "attention",
  input: "attention",
  action: "attention",
  request: "attention",
  limited: "attention",
  preparing: "working",
  working: "working",
  waiting: "waiting",
  failed: "failed",
};

/**
 * The clock of each phone row for one list build: how long the chat has worked or waited, else
 * the time since it last changed. Work is counted in whole minutes, so the first one has none.
 */
export function sessionRowElapsedLabels(now: string, resolve: M) {
  const nowMs = Date.parse(now);
  return ({ item: { thread }, timeLabel }: ThreadListThreadItem): string => {
    if (timeLabel !== "") return timeLabel;
    const status = resolveThreadListRowStatus(thread);
    if (status === "preparing" || status === "working" || status === "waiting") {
      const startedAt =
        status === "waiting"
          ? thread.latestRun?.completedAt
          : resolveThreadWorkingStartedAt(thread);
      const elapsedMs = toServerClock(thread.environmentId, nowMs) - Date.parse(startedAt ?? "");
      return elapsedMs >= 60_000 ? formatWorkingDurationLabel(elapsedMs, resolve) : "";
    }
    return formatCompactRelativeTime(
      resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
      resolve,
      nowMs,
    );
  };
}

const present = <T>(value: T | null | undefined | ""): value is T => value != null && value !== "";

const firstLine = (text: string | null | undefined) =>
  text
    ?.split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "") ?? null;

function pullRequestText(pr: ThreadPrPresentation): string {
  const text = `${pr.changeRequest.shortLabel} #${pr.number}`;
  return pr.others > 0 ? `${text} +${pr.others}` : text;
}

function changesText(
  changes: ThreadLineChanges,
  pr: ThreadPrPresentation | null,
  locale: string,
  resolve: M,
): string {
  const added = changes.additions.toLocaleString(locale);
  const removed = changes.deletions.toLocaleString(locale);
  const source =
    changes.source === "chat" || pr === null ? "chat" : changeRequestTermKind(pr.changeRequest);
  return resolve(
    msg`${plural(
      { count: changes.additions },
      { one: part`${{ added }} line added`, other: part`${{ added }} lines added` },
    )}, ${{ removed }} removed ${select(
      { source },
      {
        pr: "in the pull request",
        mr: "in the merge request",
        cr: "in the change request",
        other: "by this chat",
      },
    )}`,
  );
}

interface SessionRowPlace {
  readonly title: string;
  readonly project: string | null;
  /** The rows around it already say the project: a project folder, or the chat it belongs to. */
  readonly projectShown: boolean;
  readonly branch: string | null;
  /** Null when the list has chats of one computer. */
  readonly computer: string | null;
}

/** Everything a phone row says about a chat; it does not subscribe to or look up anything. */
export function presentSessionRow(
  input: SessionRowPlace & {
    readonly thread: Pick<EnvironmentThreadShell, "activityLine" | "changes" | "runtime">;
    readonly status: ThreadListStatus;
    readonly unread: boolean;
    readonly woke: boolean;
    readonly snoozed: boolean;
    readonly settled: boolean;
    /** The computer has not taken what was last sent. */
    readonly pendingSync: boolean;
    readonly snoozeWakeLabel: string | undefined;
    /** From `sessionRowElapsedLabels`. */
    readonly elapsedLabel: string;
    readonly pr: ThreadPrPresentation | null;
    /** What VoiceOver reads last: the provider, queued messages, a new title on its way. */
    readonly notes: ReadonlyArray<string | null>;
    readonly locale: string;
  },
  resolve: M,
): SessionRowPresentation {
  const { status, project, computer, pr, elapsedLabel, thread } = input;
  const shownProject = input.projectShown ? project : null;
  const changes = resolveThreadLineChanges({ pullRequest: pr?.changes, thread });
  const time: SessionRowTail | null =
    elapsedLabel === "" ? null : { kind: "time", label: elapsedLabel };
  const branch = pr === null ? input.branch : pullRequestText(pr);
  const changesTail: SessionRowTail | null = changes && {
    kind: "changes",
    additions: changes.additions,
    deletions: changes.deletions,
  };
  const row = (
    line: Pick<SessionRowPresentation, "lead" | "place" | "tail" | "glyph"> & {
      readonly leadTone?: SessionRowPresentation["leadTone"];
      /** The state in words, when the lead does not say it. */
      readonly state?: string;
      readonly detail?: string | null;
    },
  ): SessionRowPresentation => {
    const state = line.state ?? line.lead;
    return {
      lead: line.lead,
      leadTone: line.leadTone ?? "muted",
      place: line.place,
      computerLast: computer !== null && line.place.length > 1 && line.place.at(-1) === computer,
      tail: line.tail,
      glyph: line.glyph,
      accessibilityLabel: [
        input.title,
        state,
        project,
        pr?.accessibilityLabel ?? input.branch,
        computer,
        line.detail,
        changes && changesText(changes, pr, input.locale, resolve),
        state?.includes(elapsedLabel) ? null : elapsedLabel,
        ...input.notes,
      ]
        .filter(present)
        .join(", "),
    };
  };
  /** A state word leaves room for the project and the computer only. */
  const led = [shownProject, computer].filter(present);

  if (input.pendingSync) {
    return row({
      lead: resolve(SESSION_ROW_WORDS.unsent),
      place: led,
      tail: null,
      glyph: "unsent",
    });
  }
  if (status !== "ready") {
    const word = resolve(SESSION_ROW_WORDS[status]);
    const glyph = STATUS_GLYPH[status];
    switch (status) {
      case "working": {
        const activityLine = thread.activityLine;
        if (activityLine) {
          return row({
            lead: null,
            place: [shownProject, activityLine].filter(present),
            tail: null,
            glyph,
            state: word,
            detail: activityLine,
          });
        }
        return row({
          lead: elapsedLabel || word,
          place: led,
          tail: changesTail,
          glyph,
          state: word,
        });
      }
      case "waiting":
        return row({
          lead:
            elapsedLabel === ""
              ? word
              : resolve(
                  msg({
                    context: "chat row, waiting on background work for this long, such as 4m",
                  })`Waiting ${{ time: elapsedLabel }}`,
                ),
          place: led,
          tail: null,
          glyph,
        });
      case "failed": {
        const error = firstLine(thread.runtime?.lastError);
        return row({
          lead: word,
          leadTone: "failed",
          place: error === null ? led : [error],
          tail: null,
          glyph,
          detail: error,
        });
      }
      case "connecting":
      case "reconnecting":
      case "offline":
        return row({
          lead: word,
          place: [computer ?? shownProject].filter(present),
          tail: null,
          glyph,
        });
      default:
        return row({
          lead: word,
          leadTone: glyph === "attention" ? "waiting" : "muted",
          place: led,
          tail: null,
          glyph,
        });
    }
  }
  if (input.woke) {
    return row({ lead: resolve(SESSION_ROW_WORDS.woke), place: led, tail: null, glyph: "woke" });
  }
  if (input.unread && !input.settled) {
    return row({
      lead: resolve(SESSION_ROW_WORDS.done),
      place: led,
      tail: changesTail ?? time,
      glyph: "done",
    });
  }
  if (input.snoozed && input.snoozeWakeLabel) {
    return row({ lead: input.snoozeWakeLabel, place: led, tail: null, glyph: "snoozed" });
  }
  return row({
    lead: null,
    place: [
      shownProject,
      branch,
      // With a branch and numbers the line is full; VoiceOver still says the computer.
      present(branch) && changesTail !== null ? null : computer,
    ].filter(present),
    tail: changesTail ?? time,
    glyph: input.snoozed ? "snoozed" : input.settled ? null : pr === null ? "idle" : "pull-request",
  });
}

/** A chat that is still a draft, or waits for its computer to be sent. */
export function presentPendingSessionRow(
  input: SessionRowPlace & { readonly kind: "draft" | "pending" },
  resolve: M,
): SessionRowPresentation {
  const draft = input.kind === "draft";
  const lead = resolve(draft ? SESSION_ROW_WORDS.draft : SESSION_ROW_WORDS.unsent);
  const project = input.projectShown ? input.project : null;
  return {
    lead,
    leadTone: "muted",
    place: [project, draft ? input.branch : null, input.computer].filter(present),
    computerLast: false,
    tail: null,
    glyph: draft ? "draft" : "unsent",
    accessibilityLabel: [input.title, lead, input.project, input.branch, input.computer]
      .filter(present)
      .join(", "),
  };
}
