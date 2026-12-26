import type {
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type {
  OrchestratorMcpDelegatedTaskStatus,
  OrchestratorMcpTaskVerification,
} from "@t3tools/contracts/orchestratorMcp";
import { runRanAfter } from "@t3tools/shared/orchestrationV2ThreadError";

type CommandItem = Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }>;
type TaskCheck = OrchestratorMcpTaskVerification["checks"][number];

/** What the child's thread recorded while the task ran, and nothing its messages claim. */
export interface TaskEvidence {
  /** The task's own runs, up to the one that answered it. */
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly checkpoints: OrchestrationV2ThreadProjection["checkpoints"];
  readonly checkpointScopes: OrchestrationV2ThreadProjection["checkpointScopes"];
}

/** Turn item types `taskVerification` reads. */
export const TASK_EVIDENCE_TURN_ITEM_TYPES = [
  "command_execution",
  "file_change",
] as const satisfies ReadonlyArray<OrchestrationV2TurnItem["type"]>;

const MAX_LISTED_FILES = 50;

// Codex reports `/bin/zsh -lc <script>`. The script must be one shell word that expands nothing:
// `sh -c "pnpm" " test"` runs `pnpm`, not `pnpm test`.
const SHELL_RUN =
  /^(?:\/\S+\/)?(?:ba|z|da|k)?sh -l?c ((?:"(?:\\[\s\S]|[^"\\$`])*"|'[^']*'|[\w@%+=:,./-])+)$/u;
const WORD_PIECE = /"((?:\\[\s\S]|[^"\\])*)"|'([^']*)'|([\s\S])/gu;

function ranCommand(input: string): string {
  const command = input.trim();
  const script = SHELL_RUN.exec(command)?.[1];
  if (script === undefined) return command;
  return Array.from(
    script.matchAll(WORD_PIECE),
    ([, double, single, bare]) => double?.replace(/\\(["\\$`])/gu, "$1") ?? single ?? bare,
  )
    .join("")
    .trim();
}

function checkOutcome(
  command: string,
  item: CommandItem | undefined,
  editedAfter: boolean,
): TaskCheck {
  if (item === undefined) {
    return {
      command,
      outcome: "not_checked",
      reason: "T3 did not see the child run this exact command on its own.",
    };
  }
  const seen = {
    command,
    itemId: item.id,
    ...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
  };
  const notChecked = (reason: string): TaskCheck => ({ ...seen, outcome: "not_checked", reason });
  if (item.toolNonExecutionKind !== undefined) return notChecked("The command was not allowed to run.");
  if (item.status !== "completed" && item.status !== "failed") {
    return notChecked("The command did not finish.");
  }
  if (item.exitCode === undefined) return notChecked("The child's provider reported no exit code.");
  if (item.exitCode !== 0) return { ...seen, outcome: "failed" };
  if (item.status === "failed") {
    return notChecked("The command exited 0, but the child's provider reported it as failed.");
  }
  return editedAfter
    ? notChecked("It passed, but the child edited files after that and did not run it again.")
    : { ...seen, outcome: "passed" };
}

function changedFiles(evidence: TaskEvidence): ReadonlyArray<string> | null {
  const runIds = new Set<string>(evidence.runs.map((run) => run.id));
  const snapshots = evidence.checkpoints.filter(
    (checkpoint) =>
      checkpoint.status === "ready" && checkpoint.runId !== null && runIds.has(checkpoint.runId),
  );
  if (snapshots.length > 0) {
    // A nested repository's paths start at its own folder.
    const folders = new Map(
      evidence.checkpointScopes.flatMap((scope) =>
        scope.repositoryPath === undefined ? [] : [[scope.id, scope.label ?? scope.repositoryPath]],
      ),
    );
    return snapshots.flatMap((checkpoint) => {
      const folder = folders.get(checkpoint.scopeId);
      return checkpoint.files.map(({ path }) => (folder === undefined ? path : `${folder}/${path}`));
    });
  }
  const edited = evidence.turnItems.flatMap((item) =>
    isEdit(item)
      ? item.changes === undefined || item.changes.length === 0
        ? [item.fileName]
        : item.changes.map((change) => change.path)
      : [],
  );
  return edited.length > 0 ? edited : null;
}

/** An edit that was refused or failed changed nothing. */
const isEdit = (
  item: OrchestrationV2TurnItem,
): item is Extract<OrchestrationV2TurnItem, { readonly type: "file_change" }> =>
  item.type === "file_change" &&
  item.status !== "failed" &&
  item.status !== "cancelled" &&
  item.toolNonExecutionKind === undefined;

/**
 * Whether a finished task's checks passed, judged only by what this server recorded. A check
 * counts when its last run exited 0 and no edit tool ran after it. `evidence` is undefined for a
 * task that ran in a linked environment.
 */
export function taskVerification(input: {
  readonly status: OrchestratorMcpDelegatedTaskStatus;
  readonly checks: ReadonlyArray<string>;
  readonly evidence: TaskEvidence | undefined;
}): OrchestratorMcpTaskVerification {
  const { evidence, status } = input;
  const items = (evidence?.runs ?? [])
    .toSorted((a, b) => (runRanAfter(a, b) ? 1 : -1))
    .flatMap((run) =>
      (evidence?.turnItems ?? [])
        .filter((item) => item.runId === run.id)
        .toSorted((a, b) => a.ordinal - b.ordinal),
    );
  const lastEdit = items.findLastIndex(isEdit);
  const checks = input.checks.map((command): TaskCheck => {
    if (evidence === undefined) {
      return {
        command,
        outcome: "not_checked",
        reason: "The task ran in a linked environment, where this server cannot see its commands.",
      };
    }
    const index = items.findLastIndex(
      (item) =>
        item.type === "command_execution" &&
        (item.input.trim() === command || ranCommand(item.input) === command),
    );
    const item = items[index];
    return checkOutcome(
      command,
      item?.type === "command_execution" ? item : undefined,
      lastEdit > index,
    );
  });
  const files = evidence === undefined ? null : changedFiles({ ...evidence, turnItems: items });
  const uniqueFiles = files === null ? null : [...new Set(files)];
  return {
    state:
      status === "failed" || checks.some((check) => check.outcome === "failed")
        ? "failed"
        : status === "completed" &&
            checks.length > 0 &&
            checks.every((check) => check.outcome === "passed")
          ? "verified"
          : "unverified",
    checks,
    filesChanged: uniqueFiles?.slice(0, MAX_LISTED_FILES) ?? null,
    ...(uniqueFiles !== null && uniqueFiles.length > MAX_LISTED_FILES
      ? { filesChangedTotal: uniqueFiles.length }
      : {}),
  };
}
