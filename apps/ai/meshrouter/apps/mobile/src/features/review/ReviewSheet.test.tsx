/* oxlint-disable meshrouter/no-mock-soup-in-tests -- only the pull spinner is under test; the sheet's hooks and native views cannot load in node */
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type NativeProps = { refreshing: boolean; onPullToRefresh: () => void };

const mocks = vi.hoisted(() => ({
  native: null as null | { refreshing: boolean; onPullToRefresh: () => void },
  fallback: null as null | { refreshing: boolean; onRefresh: () => void },
  nativeAvailable: true,
  refreshSection: vi.fn<() => Promise<void>>(),
  pending: true,
}));
const none = vi.hoisted(() => () => null);

vi.mock("react-native", () => ({
  Pressable: none,
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  ScrollView: ({
    children,
    refreshControl,
  }: {
    children: ReactNode;
    refreshControl: ReactNode;
  }) => (
    <>
      {refreshControl}
      {children}
    </>
  ),
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
}));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: none }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("../../components/ui/DiffCounts", () => ({ DiffCounts: none }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: none }));
vi.mock("../../components/ui/AppText", () => ({ AppText: none }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: none }));
vi.mock("../../components/ui/Button", () => ({ Button: none }));
vi.mock("../../components/ui/Delayed", () => ({ Delayed: none }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: none }));
vi.mock("../../components/ui/ContentBand", () => ({
  ContentBand: none,
  ContentStatus: none,
  contentStatusContainerStyle: undefined,
}));
vi.mock("../../components/ui/PaneListItem", () => ({ PaneListItem: none }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/SheetPane", () => ({ SheetPane: none }));
vi.mock("../../components/ui/Toast", () => ({ Toast: none }));
vi.mock("../../components/ui/RefreshControl", () => ({
  RefreshControl: (props: { refreshing: boolean; onRefresh: () => void }) => {
    mocks.fallback = props;
    return null;
  },
}));
vi.mock("../../components/ui/useBarInset", () => ({
  useContentTopInset: () => 0,
  useSheetContentBottomInset: () => 0,
}));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => false }));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: none }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    isReady: true,
    presentation: { connection: { phase: "connected" } },
  }),
}));
vi.mock("../../state/use-thread-composer-state", () => ({
  useThreadDraftForThread: () => ({}),
}));
vi.mock("../../state/use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: "/work" }),
}));
vi.mock("../connection/EnvironmentConnectionNotice", () => ({
  EnvironmentConnectionNotice: none,
}));
vi.mock("../connection/useRetryEnvironment", () => ({ useRetryEnvironment: () => none }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../settings/appearance/useAppearanceCodeSurface", () => ({
  useAppearanceCodeSurface: () => ({ nativeReviewDiffStyle: { rowHeight: 20 } }),
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  Inspector: none,
  useAdaptiveWorkspaceLayout: () => ({ panes: {} }),
  useWorkspacePaneState: () => ({ panes: {} }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => none,
}));
vi.mock("../showcase/showcaseRenderSignal", () => ({ reportShowcaseSceneRendered: none }));
vi.mock("../diffs/nativeReviewDiffSurface", () => ({
  isNativeReviewDiffDrawEvent: () => false,
  resolveNativeReviewDiffView: () =>
    mocks.nativeAvailable
      ? (props: NativeProps) => {
          mocks.native = props;
          return null;
        }
      : null,
}));
vi.mock("./nativeReviewDiffAdapter", () => ({ NATIVE_REVIEW_DIFF_CONTENT_WIDTH: 1 }));
vi.mock("./useReviewHeaderPresentation", () => ({ useReviewHeaderPresentation: () => ({}) }));
vi.mock("./reviewModel", () => ({ getReviewSectionIdForCheckpoint: () => "" }));
vi.mock("./reviewState", () => ({
  useReviewCacheForThread: () => ({
    threadKey: "key",
    expandedFileIdsBySection: {},
    viewedFileIdsBySection: {},
  }),
}));
vi.mock("./useReviewSections", () => ({
  useReviewSections: () => ({
    error: null,
    reviewSections: [],
    selectedSection: { id: "section", title: "Changes", diff: "diff", isLoading: false },
    refreshSelectedSection: mocks.refreshSection,
    selectSection: none,
    // A background re-read of the section.
    isSelectedSectionPending: mocks.pending,
  }),
}));
vi.mock("./useReviewDiffData", () => ({
  useReviewDiffData: () => ({
    headerDiffSummary: {},
    nativeReviewDiffData: { files: [], rows: [] },
    parsedDiff: { kind: "files", files: [], notice: null },
    allFiles: [],
    fileFilter: { hiddenCount: 0, showAll: none },
    pendingReviewCommentCount: 0,
    sectionFiles: [],
    loadVisibleFile: none,
    // A file's patch loading as it scrolls into view.
    isPending: true,
  }),
}));
vi.mock("./useReviewDiffPrewarming", () => ({ useReviewDiffPrewarming: none }));
vi.mock("./reviewFileVisibility", () => ({
  useReviewFileVisibility: () => ({ collapsedFileIds: [], viewedFileIds: [] }),
}));
vi.mock("./useNativeReviewDiffBridge", () => ({
  useNativeReviewDiffBridge: () => ({ theme: { background: "#000000" } }),
}));
vi.mock("./useReviewCommentSelectionController", () => ({
  useReviewCommentSelectionController: () => ({ selectionAction: null, selectedRowIds: [] }),
}));
vi.mock("./reviewAvailability", () => ({
  resolveReviewAvailability: () => ({ showConnectionNotice: false, showSectionToolbar: false }),
}));
vi.mock("./reviewPaneSelection", () => ({ resolveSelectedReviewFileId: () => null }));
vi.mock("./review-section-menu", () => ({ buildReviewSectionMenu: () => [] }));

import { ReviewSheet } from "./ReviewSheet";

it.each([
  ["native diff", true],
  ["fallback list", false],
])("spins in the %s only for a pull", async (_name, nativeAvailable) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.nativeAvailable = nativeAvailable;
  mocks.pending = true;
  // The real one only starts the read.
  mocks.refreshSection.mockResolvedValue();
  const refreshing = () => (nativeAvailable ? mocks.native : mocks.fallback)?.refreshing;
  const root = createRoot(document.createElement("div"));
  const params = { environmentId: "environment", threadId: "thread" };
  const render = () => act(() => root.render(<ReviewSheet route={{ params } as never} />));
  render();

  expect(refreshing()).toBe(false);
  await act(async () =>
    nativeAvailable ? mocks.native?.onPullToRefresh() : mocks.fallback?.onRefresh(),
  );
  expect(refreshing()).toBe(true);
  mocks.pending = false;
  render();
  expect(refreshing()).toBe(false);
  act(() => root.unmount());
});
