import { useAtomValue } from "@effect/atom-react";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import type { VcsStatusResult } from "@t3tools/contracts/git";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { composerPullRequests } from "../../state/pull-requests";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadSelection } from "../../state/use-thread-selection";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import {
  LinkedPullRequestRow,
  linkedPullRequestKey,
  useLinkedPullRequestLines,
} from "./LinkedPullRequestList";
import {
  DetailDiffStat,
  DetailIconButton,
  DetailRow,
  DetailSection,
  DetailSectionAction,
} from "./ThreadDetailsRow";
import { useLinkedPullRequestActions } from "./useLinkedPullRequestActions";

/** The chat's uncommitted and branch changes, then each of its pull requests. */
export function ThreadDetailsChanges(props: {
  readonly status: VcsStatusResult | null;
  /** False where the chat reaches no repository, so there is no diff to review. */
  readonly canReview: boolean;
  readonly onReview: () => void;
}) {
  const gt = useGT();
  const {
    selectedThread: thread,
    selectedThreadProject: project,
    selectedEnvironmentRuntime: runtime,
  } = useThreadSelection();
  const lines = useLinkedPullRequestLines(thread, runtime);
  const actions = useLinkedPullRequestActions({ thread, project, runtime });
  const openPullRequest = useOpenPullRequest({ replace: true, context: thread ?? undefined });
  const status = props.status?.isRepo ? props.status : null;
  const uncommitted = status?.hasWorkingTreeChanges ? status.workingTree : null;
  const branch = status?.branchChanges;
  const branchDiff =
    branch?.baseRef && branch.insertions + branch.deletions > 0
      ? { ...branch, baseRef: branch.baseRef }
      : null;
  // The branch's own pull request, when nothing linked it to the chat yet.
  const branchPr =
    status?.pr && !lines.some((line) => line.link.url === status.pr?.url) ? status.pr : null;
  if (!uncommitted && !branchDiff && !branchPr && lines.length === 0) return null;

  return (
    <DetailSection
      title={gt`Changes`}
      trailing={
        props.canReview ? (
          <DetailSectionAction label={gt`Review`} onPress={props.onReview} />
        ) : undefined
      }
    >
      {uncommitted ? (
        <DetailRow
          key="uncommitted"
          icon="plusminus"
          label={gt`Uncommitted`}
          detail={
            <DetailDiffStat
              additions={formatDiffCount(uncommitted.insertions)}
              deletions={formatDiffCount(uncommitted.deletions)}
            />
          }
          onPress={props.onReview}
        />
      ) : null}
      {branchDiff ? (
        <DetailRow
          key="branch"
          icon="arrow.triangle.branch"
          label={gt`vs ${{ ref: branchDiff.baseRef }}`}
          ellipsize="middle"
          detail={
            <DetailDiffStat
              additions={formatDiffCount(branchDiff.insertions)}
              deletions={formatDiffCount(branchDiff.deletions)}
            />
          }
          onPress={props.onReview}
        />
      ) : null}
      {branchPr ? (
        <DetailRow
          key="branch-pr"
          icon={PullRequestGlyph.pullRequest}
          label={branchPr.title}
          detail={`#${branchPr.number}`}
          onPress={() => void openPullRequest(branchPr.url)}
        />
      ) : null}
      {lines.map((line) => (
        <View key={linkedPullRequestKey(line)}>
          <View className="flex-row items-center">
            <View className="min-w-0 flex-1">
              <LinkedPullRequestRow
                line={line}
                separator={false}
                surfaceClassName="text-sheet-solid"
                openPullRequest={openPullRequest}
                actions={actions}
              />
            </View>
            <Menu
              title={`#${line.link.number} · ${line.link.repository}`}
              actions={actions.menuActions(line.link)}
              onPressAction={({ nativeEvent }) =>
                actions.onMenuAction(line.link, nativeEvent.event)
              }
            >
              <DetailIconButton icon="ellipsis" accessibilityLabel={gt`Pull request actions`} />
            </Menu>
          </View>
          <MarkReadyButton link={line.link} />
        </View>
      ))}
    </DetailSection>
  );
}

/** A draft's way forward. The server refuses it from a viewer who may not take it. */
function MarkReadyButton({ link }: { readonly link: ThreadPullRequestLink }) {
  const gt = useGT();
  const { selectedThread: thread } = useThreadSelection();
  const permitted = useAtomValue(
    composerPullRequests.runAction.permissionAtom(thread!.environmentId),
  );
  const run = useAtomCommand(composerPullRequests.runAction, { reportFailure: false });
  const snapshot = link.snapshot;
  if (!permitted || snapshot?.state !== "open" || !snapshot.isDraft) return null;
  const markReady = async () => {
    const result = await run({
      environmentId: thread!.environmentId,
      input: {
        projectId: thread!.projectId,
        repository: link.repository,
        number: link.number,
        host: link.host,
        action: "ready",
      },
    });
    if (result._tag === "Failure") Dialog.alert(gt`Couldn't mark this ready for review`);
  };
  return (
    <View className="items-start pb-3 pl-12">
      <Button
        label={gt`Mark ready for review`}
        size="compact"
        onPress={() =>
          Dialog.confirm({
            title: gt`Mark ready for review`,
            message: `#${link.number} · ${snapshot.title}`,
            confirmText: gt`Mark ready for review`,
            onConfirm: () => void markReady(),
          })
        }
      />
    </View>
  );
}
