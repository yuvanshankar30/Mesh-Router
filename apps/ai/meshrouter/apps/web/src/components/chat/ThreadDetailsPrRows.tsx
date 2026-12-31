import { ThreadDetailsMoreButton } from "./ThreadDetailsControl";
import type { EnvironmentId, ProjectId } from "@meshrouter/contracts/baseSchemas";
import type { ScopedThreadRef } from "@meshrouter/contracts/environment";
import type { VcsStatusResult } from "@meshrouter/contracts/git";
import type { ThreadPullRequestLink } from "@meshrouter/contracts/threadPullRequest";
import type { EnvironmentProject } from "@meshrouter/client-runtime/state/shell";
import {
  pullRequestListLines,
  resolveThreadPullRequestChains,
  threadPullRequestKeyOf,
} from "@meshrouter/client-runtime/thread-pull-requests";
import { THREAD_PANEL_ROWS_VISIBLE } from "@meshrouter/client-runtime/state/thread-panel";
import { useMessages } from "gt-react";
import type { ComponentProps, MouseEvent as ReactMouseEvent } from "react";

import { sourceControlClients } from "@meshrouter/client-runtime/source-control-clients";
import {
  findProjectForChangeRequest,
  findProjectOnChangeRequestHost,
} from "@meshrouter/client-runtime/change-request-links";

import {
  type ComposerThreadTarget,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { threadEnvironment, useBranchPullRequestLinkedElsewhere } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment } from "~/state/vcs";
import { setThreadDetailsExpanded, useThreadDetailsExpanded } from "~/threadDetailsExpandedStore";

import { useOpenPrLink } from "../../lib/openPullRequestLink";
import {
  useLinkedPullRequestStatus,
  prStatusIndicator,
  resolveDisplayedThreadPr,
  useThreadDisplayedPullRequest,
} from "../ThreadStatusIndicators";

import { ThreadDetailsPrRow } from "./ThreadDetailsPrRow";

function ThreadDetailsPrLinkRow({
  environmentId,
  projectId,
  link,
  onOpen,
  onActed,
  onStopWatching,
  composerTarget,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  link: ThreadPullRequestLink;
  onOpen: (event: ReactMouseEvent<HTMLElement>) => void;
  onActed?: (() => void) | undefined;
  onStopWatching?: (() => void) | undefined;
  composerTarget?: ComposerThreadTarget | undefined;
}) {
  const m = useMessages();
  const projects = useProjects();
  const parsed = sourceControlClients.parseChangeRequestUrl(link.url)?.link;
  const project =
    parsed === undefined
      ? null
      : (findProjectOnChangeRequestHost(
          projects.filter((candidate) => candidate.environmentId === environmentId),
          parsed,
        ) ?? null);
  const linked = useLinkedPullRequestStatus(environmentId, projectId, link);
  const pr = linked?.pr ?? null;
  return (
    <ThreadDetailsPrRow
      environmentId={environmentId}
      pr={pr}
      number={link.number}
      reference={link}
      status={prStatusIndicator(pr, linked?.sourceControlProvider, m)}
      project={project}
      label={`#${link.number}${pr?.title ? `: ${pr.title}` : ""}`}
      onOpen={onOpen}
      onStopWatching={onStopWatching}
      composerTarget={composerTarget}
      {...(onActed ? { onActed } : {})}
    />
  );
}

function ThreadDetailsPrRows({
  threadRef,
  projectId,
  links,
  currentLink,
  onOpenLink,
  ...row
}: ComponentProps<typeof ThreadDetailsPrRow> & {
  threadRef: ScopedThreadRef;
  projectId: ProjectId | null;
  links: ReadonlyArray<ThreadPullRequestLink>;
  currentLink: ThreadPullRequestLink | null;
  onOpenLink: (event: ReactMouseEvent<HTMLElement>, url: string) => void;
}) {
  const expanded = useThreadDetailsExpanded(threadRef, "pullRequests");
  const watch = useAtomCommand(threadEnvironment.watchPullRequest, { reportFailure: true });
  const stopWatching = (link: ThreadPullRequestLink | null) =>
    link?.watch === undefined
      ? undefined
      : () =>
          void watch({
            environmentId: threadRef.environmentId,
            input: {
              threadId: threadRef.threadId,
              host: link.host,
              repository: link.repository,
              number: link.number,
              watching: false,
            },
          });
  const currentRow = <ThreadDetailsPrRow {...row} onStopWatching={stopWatching(currentLink)} />;
  const rest =
    currentLink === null
      ? []
      : pullRequestListLines(resolveThreadPullRequestChains(links))
          .map((line) => line.link)
          .filter((link) => threadPullRequestKeyOf(link) !== threadPullRequestKeyOf(currentLink));
  const visible = expanded ? rest : rest.slice(0, THREAD_PANEL_ROWS_VISIBLE - 1);
  const hidden = rest.length - (THREAD_PANEL_ROWS_VISIBLE - 1);
  return (
    <>
      {currentRow}
      {visible.map((link) => (
        <ThreadDetailsPrLinkRow
          key={threadPullRequestKeyOf(link)}
          environmentId={row.environmentId}
          projectId={projectId}
          link={link}
          onOpen={(event) => onOpenLink(event, link.url)}
          onActed={row.onActed}
          onStopWatching={stopWatching(link)}
          composerTarget={row.composerTarget}
        />
      ))}
      {hidden > 0 ? (
        <ThreadDetailsMoreButton
          expanded={expanded}
          remaining={hidden}
          onToggle={() => setThreadDetailsExpanded(threadRef, "pullRequests", !expanded)}
        />
      ) : null}
    </>
  );
}

/** Linked pull requests need no repository; only the branch's own pull request comes from git. */
export function ThreadDetailsThreadPrRows({
  threadRef,
  project,
  branchPr = null,
  branchSourceControlProvider,
  onActed,
  composerTarget,
}: {
  threadRef: ScopedThreadRef;
  project: EnvironmentProject | null;
  branchPr?: VcsStatusResult["pr"];
  branchSourceControlProvider?: VcsStatusResult["sourceControlProvider"];
  onActed?: () => void;
  composerTarget?: ComposerThreadTarget | undefined;
}) {
  const thread = useQuietThreadShell(threadRef);
  const displayed = useThreadDisplayedPullRequest(
    threadRef.environmentId,
    thread,
    branchPr,
    branchSourceControlProvider,
  );
  const openPrLink = useOpenPrLink(threadRef);
  const { currentLink, pr, number, url } = displayed;
  const projects = useProjects();
  const parsed =
    currentLink === null
      ? undefined
      : sourceControlClients.parseChangeRequestUrl(currentLink.url)?.link;
  // Merge settings belong to the project holding the linked repository, the thread's own first.
  const rowProject =
    parsed === undefined || (project !== null && findProjectForChangeRequest([project], parsed))
      ? project
      : (findProjectForChangeRequest(
          projects.filter((candidate) => candidate.environmentId === threadRef.environmentId),
          parsed,
        ) ?? project);
  if (number === undefined || url === undefined) return null;
  return (
    <ThreadDetailsPrRows
      threadRef={threadRef}
      projectId={thread?.projectId ?? null}
      links={thread?.pullRequests ?? []}
      currentLink={currentLink}
      onOpenLink={openPrLink}
      environmentId={threadRef.environmentId}
      pr={pr}
      number={number}
      reference={currentLink}
      status={displayed.status}
      project={rowProject}
      label={`#${number}${pr?.title.trim() ? `: ${pr.title}` : ""}`}
      onOpen={(event) => openPrLink(event, url)}
      composerTarget={composerTarget}
      {...(onActed ? { onActed } : {})}
    />
  );
}

/** The chat's pull requests where it works in a repository: linked ones, and its branch's own. */
export function ThreadDetailsBranchPrRows({
  threadRef,
  project,
  cwd,
  worktreePath,
  draftId,
  branchOverride,
  composerTarget,
}: {
  threadRef: ScopedThreadRef;
  project: EnvironmentProject | null;
  cwd: string;
  worktreePath: string | null;
  draftId?: DraftId | undefined;
  /** The branch picked for the next send, before the server has it. */
  branchOverride?: string | null | undefined;
  composerTarget?: ComposerThreadTarget | undefined;
}) {
  const thread = useQuietThreadShell(threadRef);
  const draft = useComposerDraftStore((store) =>
    draftId ? store.getDraftSession(draftId) : store.getDraftThreadByRef(threadRef),
  );
  const status = useEnvironmentQuery(
    vcsEnvironment.status({ environmentId: threadRef.environmentId, input: { cwd } }),
  );
  const detected = resolveDisplayedThreadPr({
    threadBranch:
      branchOverride !== undefined ? branchOverride : (thread?.branch ?? draft?.branch ?? null),
    gitStatus: status.data,
    pullRequests: thread?.pullRequests,
  });
  const linkedElsewhere = useBranchPullRequestLinkedElsewhere(
    threadRef.environmentId,
    thread ?? (draft ? { projectId: draft.projectId, worktreePath, pullRequests: [] } : null),
    detected,
  );
  return (
    <ThreadDetailsThreadPrRows
      threadRef={threadRef}
      project={project}
      branchPr={linkedElsewhere ? null : detected}
      branchSourceControlProvider={status.data?.sourceControlProvider}
      onActed={() => status.refresh()}
      composerTarget={composerTarget}
    />
  );
}
