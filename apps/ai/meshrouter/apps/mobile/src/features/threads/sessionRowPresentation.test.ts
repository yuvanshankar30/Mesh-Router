import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { resolveThreadListRowStatus } from "@meshrouter/client-runtime/state/thread-list";
import { SourceControlProviderKind } from "@meshrouter/contracts/sourceControl";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { presentThreadPr, type ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  presentPendingSessionRow,
  presentSessionRow,
  sessionRowElapsedLabels,
  type SessionRowPresentation,
} from "./sessionRowPresentation";
import type { ThreadListThreadItem } from "./threadList";

type Input = Parameters<typeof presentSessionRow>[0];

const pr = (
  changes: ThreadPrPresentation["changes"],
  provider: "github" | "gitlab" = "github",
): ThreadPrPresentation => ({
  ...presentThreadPr(
    {
      number: 12,
      title: "Fix",
      url: "https://example.com/12",
      baseRef: "main",
      headRef: "fix",
      state: "open",
    },
    {
      kind: SourceControlProviderKind.make(provider),
      name: provider,
      baseUrl: "https://example.com",
    },
  ),
  changes,
});

const row = (input: Partial<Input> = {}, thread: Partial<Input["thread"]> = {}) =>
  presentSessionRow(
    {
      title: "Fix login",
      project: "app",
      projectShown: true,
      branch: null,
      computer: null,
      thread: { activityLine: null, changes: null, runtime: null, ...thread },
      status: "ready",
      unread: false,
      woke: false,
      snoozed: false,
      settled: false,
      pendingSync: false,
      snoozeWakeLabel: undefined,
      elapsedLabel: "2h",
      pr: null,
      notes: [],
      locale: "en-US",
      ...input,
    },
    mSource,
  );

/** The line as it reads on screen, with its glyph. */
const line = ({ lead, place, tail, glyph }: SessionRowPresentation) =>
  `${[
    lead,
    ...place,
    tail?.kind === "changes" ? `+${tail.additions} −${tail.deletions}` : tail?.label,
  ]
    .filter((part) => part != null)
    .join(" · ")} [${glyph}]`;

const changes = { additions: 31, deletions: 4 };
const failed = (lastError: string | null) =>
  ({ runtime: { lastError } }) as unknown as Partial<Input["thread"]>;

describe("presentSessionRow", () => {
  it.each<[string, SessionRowPresentation, string]>([
    ["idle, no git", row(), "app · 2h [idle]"],
    ["idle, branch", row({ branch: "fix" }), "app · fix · 2h [idle]"],
    ["changed lines", row({ branch: "fix" }, { changes }), "app · fix · +31 −4 [idle]"],
    [
      "pull request, whose own lines win",
      row({ branch: "fix", pr: pr({ additions: 310, deletions: 24 }) }, { changes }),
      "app · PR #12 · +310 −24 [pull-request]",
    ],
    ["merge request", row({ pr: pr(null, "gitlab") }), "app · MR #12 · 2h [pull-request]"],
    [
      "running, the agent has said something",
      row({ status: "working", elapsedLabel: "25m" }, { activityLine: "Reading tests", changes }),
      "app · Reading tests [working]",
    ],
    [
      "running, first minute",
      row({ status: "working", elapsedLabel: "" }),
      "Working · app [working]",
    ],
    [
      "running",
      row({ status: "working", elapsedLabel: "25m" }, { changes }),
      "25m · app · +31 −4 [working]",
    ],
    ["setting up", row({ status: "preparing" }), "Setting up · app [working]"],
    [
      "waiting on background work",
      row({ status: "waiting", elapsedLabel: "4m" }),
      "Waiting 4m · app [waiting]",
    ],
    [
      "needs approval",
      row({ status: "approval", branch: "fix" }),
      "Needs approval · app [attention]",
    ],
    ["asked a question", row({ status: "input" }), "Has a question · app [attention]"],
    ["needs you outside the chat", row({ status: "action" }), "Needs you · app [attention]"],
    ["guest request", row({ status: "request" }), "Guest request · app [attention]"],
    ["usage limit", row({ status: "limited" }), "Limit reached · app [attention]"],
    ["failed", row({ status: "failed" }), "Failed · app [failed]"],
    [
      "failed, with the first line of its error",
      row({ status: "failed" }, failed("\n Port is taken \nat line 3")),
      "Failed · Port is taken [failed]",
    ],
    ["finished, unread", row({ unread: true }, { changes }), "Done · app · +31 −4 [done]"],
    ["woke from snooze", row({ woke: true, unread: true }), "Woke · app [woke]"],
    [
      "snoozed",
      row({ snoozed: true, settled: false, snoozeWakeLabel: "Tomorrow 9:00", pr: pr(null) }),
      "Tomorrow 9:00 · app [snoozed]",
    ],
    ["settled", row({ settled: true, unread: true }), "app · 2h [null]"],
    ["not sent yet", row({ pendingSync: true, unread: true }), "Sends on reconnect · app [unsent]"],
    [
      "at work when its computer went offline",
      row({ status: "offline" }),
      "Offline · app [offline]",
    ],
    [
      "at work, offline, with several computers",
      row({ status: "offline", computer: "studio" }),
      "Offline · studio [offline]",
    ],
  ])("%s", (_name, presentation, expected) => expect(line(presentation)).toBe(expected));

  it.each<[string, SessionRowPresentation, string]>([
    ["no project", row({ project: null }), "2h [idle]"],
    ["nothing at all", row({ project: null, elapsedLabel: "" }), " [idle]"],
    ["nothing changed", row({}, { changes: { additions: 0, deletions: 0 } }), "app · 2h [idle]"],
    ["empty branch", row({ branch: "" }), "app · 2h [idle]"],
    ["failed without words", row({ status: "failed" }, failed(" \n ")), "Failed · app [failed]"],
  ])("leaves out what is not known: %s", (_name, presentation, expected) =>
    expect(line(presentation)).toBe(expected),
  );

  it("names the computer unless a branch and numbers fill the line", () => {
    const studio = { computer: "studio" };
    expect(line(row(studio))).toBe("app · studio · 2h [idle]");
    expect(line(row({ ...studio, branch: "fix" }))).toBe("app · fix · studio · 2h [idle]");
    expect(line(row(studio, { changes }))).toBe("app · studio · +31 −4 [idle]");
    const full = row({ ...studio, branch: "fix" }, { changes });
    expect(line(full)).toBe("app · fix · +31 −4 [idle]");
    expect(full.accessibilityLabel).toContain("app, fix, studio,");
    expect(line(row({ ...studio, status: "approval" }))).toBe(
      "Needs approval · app · studio [attention]",
    );
  });

  it("leaves the project out where the rows around it say it, but not for VoiceOver", () => {
    const grouped = row({ projectShown: false, branch: "fix" });
    expect(line(grouped)).toBe("fix · 2h [idle]");
    expect(grouped.accessibilityLabel).toBe("Fix login, app, fix, 2h");
  });

  it("puts what needs the person before every other state", () => {
    const all = { woke: true, unread: true, snoozed: true, snoozeWakeLabel: "9:00", pr: pr(null) };
    expect(row({ ...all, status: "approval" }).glyph).toBe("attention");
    expect(row(all).glyph).toBe("woke");
    expect(row({ ...all, woke: false }).glyph).toBe("done");
    expect(row({ ...all, woke: false, unread: false }).glyph).toBe("snoozed");
    expect(row({ pr: pr(null) }).glyph).toBe("pull-request");
  });

  it("colours only the words that ask for something or failed", () => {
    expect(row({ status: "approval" }).leadTone).toBe("waiting");
    expect(row({ status: "failed" }).leadTone).toBe("failed");
    expect(row({ status: "preparing" }).leadTone).toBe("muted");
    expect(row({ unread: true }).leadTone).toBe("muted");
  });

  it("says Offline only for a chat that was at work, whatever else its computer lists", () => {
    const offline = (overrides: Parameters<typeof makeThreadShellFixture>[0]) => {
      const thread = makeThreadShellFixture({ connectionPhase: "offline", ...overrides });
      return line(row({ status: resolveThreadListRowStatus(thread), pr: pr(null) }, thread));
    };
    const running = { status: "running" } as unknown as ReturnType<
      typeof makeThreadShellFixture
    >["runtime"];
    expect(offline({ runtime: running })).toBe("Offline · app [offline]");
    expect(offline({ runtime: running, hasPendingApprovals: true })).toBe(
      "Needs approval · app [attention]",
    );
    expect(offline({ runtime: null })).toBe("app · PR #12 · 2h [pull-request]");
  });

  it("reads the row in one sentence, saying whose lines they are", () => {
    const one = { additions: 1, deletions: 1204 };
    expect(
      row({ branch: "fix", notes: ["Codex", null] }, { changes: one }).accessibilityLabel,
    ).toBe("Fix login, app, fix, 1 line added, 1,204 removed by this chat, 2h, Codex");
    expect(row({ pr: pr(changes) }).accessibilityLabel).toBe(
      "Fix login, app, #12 pull request open, 31 lines added, 4 removed in the pull request, 2h",
    );
    expect(row({ pr: pr(changes, "gitlab") }).accessibilityLabel).toContain(
      "31 lines added, 4 removed in the merge request",
    );
    expect(
      row({ status: "working", elapsedLabel: "25m" }, { activityLine: "Reading tests" })
        .accessibilityLabel,
    ).toBe("Fix login, Working, app, Reading tests, 25m");
    expect(row({ status: "waiting", elapsedLabel: "4m" }).accessibilityLabel).toBe(
      "Fix login, Waiting 4m, app",
    );
  });
});

describe("presentPendingSessionRow", () => {
  const place = {
    title: "New idea",
    project: "app",
    projectShown: true,
    branch: "main",
    computer: null,
  };

  it("shows a draft with its branch, and an unsent chat with its project", () => {
    expect(line(presentPendingSessionRow({ ...place, kind: "draft" }, mSource))).toBe(
      "Draft · app · main [draft]",
    );
    expect(line(presentPendingSessionRow({ ...place, kind: "pending" }, mSource))).toBe(
      "Sends on reconnect · app [unsent]",
    );
  });
});

describe("sessionRowElapsedLabels", () => {
  const now = "2026-06-02T12:00:30.000Z";
  const label = (
    thread: Parameters<typeof makeThreadShellFixture>[0],
    timeLabel: string = "",
  ): string =>
    sessionRowElapsedLabels(
      now,
      mSource,
    )({
      timeLabel,
      item: {
        thread: makeThreadShellFixture({
          environmentId: EnvironmentId.make("env"),
          ...thread,
        }),
      },
    } as unknown as ThreadListThreadItem);
  const running = (activityStartedAt: string) =>
    ({
      runtime: { status: "running", activeRunId: "run", activityStartedAt },
    }) as unknown as Parameters<typeof makeThreadShellFixture>[0];

  it("counts work in whole minutes, and says nothing in the first one", () => {
    expect(label(running("2026-06-02T11:35:00.000Z"))).toBe("25m");
    expect(label(running("2026-06-02T11:59:40.000Z"))).toBe("");
  });

  it("keeps the list's own label, else counts from the last change", () => {
    expect(label({}, "3d")).toBe("3d");
    expect(label({ updatedAt: "2026-06-02T10:00:00.000Z" })).toBe("2h");
  });
});
