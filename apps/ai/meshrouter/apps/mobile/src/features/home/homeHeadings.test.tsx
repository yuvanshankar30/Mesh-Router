/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real heading rows rendered to text; the native views they draw with, and what the chat rows beside them need, are stood in */
import type { ThreadListProjectFolderListItem } from "@meshrouter/client-runtime/state/thread-list";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  renderThreadListProjectFolderRow,
  ThreadListPinnedHeader,
} from "../threads/thread-list-items";
import type { HomeProjectScope } from "./homeThreadList";

vi.mock("react-native", () => {
  const Box = (props: {
    accessibilityLabel?: string;
    accessibilityRole?: string;
    className?: string;
    children?: ReactNode;
  }) => (
    <div role={props.accessibilityRole} aria-label={props.accessibilityLabel}>
      {props.children}
    </div>
  );
  return {
    Platform: { OS: "ios", select: (options: { ios?: unknown }) => options.ios },
    Pressable: (props: Parameters<typeof Box>[0]) => (
      <div data-press>
        <Box {...props} />
      </div>
    ),
    Text: Box,
    View: Box,
    useWindowDimensions: () => ({ fontScale: 1 }),
  };
});
vi.mock("../../components/ui/AppText", () => {
  const Text = (props: { children: ReactNode }) => <span>{props.children}</span>;
  return { AppText: Text, ControlText: Text };
});
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => <i data-symbol={props.name} />,
}));
// Only the chat rows use these.
const stub = vi.hoisted(() => () => null);
vi.mock("../threads/ThreadListStatusDot", () => ({ ThreadListStatusDot: stub }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: stub }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/RowPressable", () => ({ RowPressable: stub }));
vi.mock("../keyboard/ThreadJumpHintBadge", () => ({ ThreadJumpHintBadge: stub }));
vi.mock("../threads/CustomSnoozeSheet", () => ({ CustomSnoozeSheet: stub }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: stub }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: stub }));
vi.mock("../../state/threads", () => ({
  staleThreadRowEnvironmentIdsAtom: stub,
  threadEnvironment: stub,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: stub }));
vi.mock("../threads/use-visible-second-clock", () => ({ useVisibleSecondClock: stub }));
vi.mock("@react-navigation/native", () => ({ StackActions: stub, useNavigation: stub }));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: stub }));
vi.mock("../../components/ui/Menu", () => ({ Menu: stub }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({ EnvironmentMachineSymbol: stub }));
vi.mock("../threads/ThreadGroupEditSheet", () => ({
  ThreadGroupIcon: stub,
  ThreadGroupTint: stub,
}));
vi.mock("../../components/ProjectFavicon", () => ({ ProjectFavicon: stub }));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: stub,
  ProviderInstanceIcon: stub,
  providerInstanceNameLabel: stub,
}));
vi.mock("../../lib/clock", () => ({ useNowAfter: stub }));
vi.mock("../../lib/changeRequestTerm", () => ({ changeRequestTermKind: stub }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: stub }));
vi.mock("../../lib/copyThreadReference", () => ({ copyThreadReference: stub }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: stub }));
vi.mock("../../lib/mobileTheme", () => ({ flattenThemeColor: stub, themeColorWithAlpha: stub }));
vi.mock("../../components/ui/useControlTheme", () => ({ useControlTheme: stub }));
vi.mock("../../state/pending-new-tasks-model", () => ({
  pendingDraftBranchNeedsRefs: stub,
  resolvePendingDraftBranch: stub,
}));
vi.mock("../../state/queries", () => ({ useBranches: stub }));
vi.mock("../threads/use-new-task-project-defaults", () => ({ useNewTaskProjectDefaults: stub }));
vi.mock("../../state/thread-pr-presentation", () => ({
  presentThreadLinkedPullRequests: stub,
  resolveThreadPrBadgeAction: stub,
}));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: stub }));
vi.mock("../home/swipe-row-activation", () => ({ useSwipeRowDormant: stub }));
vi.mock("../home/thread-swipe-actions", () => ({ ThreadSwipeable: stub }));
vi.mock("../threads/thread-title-regeneration-menu", () => ({
  buildThreadTitleRegenerationMenuItems: stub,
}));
vi.mock("../threads/useThreadWorkspace", () => ({ useCanMoveThreadWorkspace: stub }));
vi.mock("../threads/turnThreadIntoProject", () => ({
  canTurnThreadIntoProject: stub,
  turnThreadIntoProject: stub,
}));
vi.mock("../threads/threadGroupActions", () => ({
  addThreadToNewGroup: stub,
  joinThreadGroup: stub,
  removeThreadFromGroup: stub,
  runThreadGroupHeadingAction: stub,
  ungroupThreadGroup: stub,
}));
vi.mock("../home/threadArchive", () => ({ threadCanArchive: stub }));
vi.mock("../threads/queued-message-icon", () => ({ QueuedMessageIcon: stub }));
vi.mock("../threads/SessionRow", () => ({ SessionRow: stub }));
vi.mock("../threads/sessionRowPresentation", () => ({
  presentPendingSessionRow: stub,
  presentSessionRow: stub,
}));
vi.mock("../threads/threadRowStop", () => ({
  canStopThreadFromList: stub,
  THREAD_ROW_STOP_MESSAGE: stub,
}));
vi.mock("../threads/thread-search-match", () => ({ ThreadSearchMatchExcerpt: stub }));
vi.mock("../threads/ThreadHostPressureIcon", () => ({
  ThreadHostPressureIcon: stub,
  showThreadHostPressureNote: stub,
  useThreadHostPressureNote: stub,
}));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: stub,
  useTextScale: stub,
}));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: stub }));
vi.mock("../pull-requests/pullRequestStatus", () => ({ pullRequestStatus: stub }));

const PANES = ["phone", "sidebar", "screen"] as const;

const scopeByKey = new Map([["app", { key: "app", title: "Website" } as HomeProjectScope]]);

function folderHeading(pane: (typeof PANES)[number], onToggle?: () => void) {
  return renderToStaticMarkup(
    renderThreadListProjectFolderRow({
      item: {
        type: "list-project-folder",
        key: "folder:app",
        folderKey: "app",
        collapsed: false,
        dot: null,
      } as ThreadListProjectFolderListItem,
      scopeByKey,
      resolveNewThreadProject: () => undefined,
      onNewThreadInProject: () => {},
      onToggle,
      onToggleShowAll: () => {},
      pane,
    }),
  );
}

function pinnedHeading(pane: (typeof PANES)[number], onToggle?: () => void) {
  return renderToStaticMarkup(
    <ThreadListPinnedHeader collapsed={false} pane={pane} onToggle={onToggle} />,
  );
}

describe("the headings under Needs you", () => {
  it.each(
    PANES.flatMap((pane) => [
      { pane, name: "Pinned", heading: pinnedHeading },
      { pane, name: "Website", heading: folderHeading },
    ]),
  )("shows $name on the $pane with no arrow and nothing to press", ({ pane, name, heading }) => {
    // While the list is filtered everything is open, so a heading has nothing to fold.
    const still = heading(pane);
    expect(still).toContain(name);
    expect(still).toContain('role="header"');
    expect(still).not.toContain("chevron.down");
    expect(still).not.toContain("data-press");

    const folding = heading(pane, () => {});
    expect(folding).toContain("chevron.down");
    expect(folding).toContain("data-press");
  });
});
