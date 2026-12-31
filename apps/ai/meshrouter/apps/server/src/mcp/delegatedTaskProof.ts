import type {
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@meshrouter/contracts/orchestrationV2";
import type {
  OrchestratorMcpDelegatedTaskStatus,
  OrchestratorMcpTaskVerification,
} from "@meshrouter/contracts/orchestratorMcp";
import { runRanAfter } from "@meshrouter/shared/orchestrationV2ThreadError";

type CommandItem = Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }>;
type TaskCheck = OrchestratorMcpTaskVerification["checks"][number];

/** What the child's thread recorded while the task ran, and nothing its messages claim. */
export interface TaskEvidence {
  /** The task's own runs, up to the one that answered it. */
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly checkpoints: OrchestrationV2ThreadProjection["checkpoints"];
  readonly checkpointScopes: OrchestrationV2ThreadProjection["checkpointScopes"];
  /** The folder the task works in, or null when it cannot be told. */
  readonly folder: string | null;
  /** What the child ran after the answer. Their items, in `turnItems`, can only unverify it. */
  readonly laterRuns: ReadonlyArray<OrchestrationV2Run>;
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

/** Commands that leave the files alone, with nothing chained or redirected. */
const READ_ONLY =
  /^(?:git (?:status|diff|log|show)|ls|cat|rg|grep|head|tail|wc|pwd)(?: [^;&|<>`$\n]*)?$/u;

const sameFolder = (a: string, b: string) => a.replace(/\/+$/u, "") === b.replace(/\/+$/u, "");

const FOLDER_CHANGE =
  /(?:^|[;&|({\n]|\b(?:then|do|else)\s)\s*(?:cd|pushd|popd)(?![\w-])([^;&|)\n]*)/gu;

/** Whether a command may leave a shell that stays open somewhere else than `folder`. */
const mayLeave = (item: OrchestrationV2TurnItem, folder: string) =>
  item.type === "command_execution" &&
  item.toolNonExecutionKind === undefined &&
  Array.from(ranCommand(item.input).matchAll(FOLDER_CHANGE)).some(
    ([, target = ""]) => !sameFolder(target.trim().replace(/^(["'])(.*)\1$/u, "$2"), folder),
  );

function checkOutcome(
  command: string,
  item: CommandItem | undefined,
  evidence: Pick<TaskEvidence, "folder"> | undefined,
  around: {
    readonly earlier: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly edited: boolean;
    readonly unknownCommand: boolean;
  },
): TaskCheck {
  if (item === undefined) {
    return {
      command,
      outcome: "not_checked",
      reason: "MeshRouter did not see the child run this exact command on its own.",
    };
  }
  const seen = {
    command,
    itemId: item.id,
    ...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
  };
  const notChecked = (reason: string): TaskCheck => ({ ...seen, outcome: "not_checked", reason });
  if (item.toolNonExecutionKind !== undefined)
    return notChecked("The command was not allowed to run.");
  if (item.status !== "completed" && item.status !== "failed") {
    return notChecked("The command did not finish.");
  }
  if (item.exitCode === undefined) return notChecked("The child's provider reported no exit code.");
  if (item.exitCode !== 0) return { ...seen, outcome: "failed" };
  if (item.status === "failed") {
    return notChecked("The command exited 0, but the child's provider reported it as failed.");
  }
  if (around.edited) {
    return notChecked("It passed, but the child edited files after that and did not run it again.");
  }
  if (around.unknownCommand) {
    return notChecked(
      "It passed, but a later command may have changed files and it was not run again.",
    );
  }
  if (item.cwd === undefined) {
    return notChecked(
      "It passed, but MeshRouter cannot tell which folder it ran in: none was recorded for this command.",
    );
  }
  const folder = evidence?.folder ?? null;
  if (folder === null) {
    return notChecked("It passed, but MeshRouter cannot tell which folder the task works in.");
  }
  if (item.cwdAssumed === true && around.earlier.some((other) => mayLeave(other, folder))) {
    return notChecked(
      "It passed, but an earlier command changed folder and the child's provider does not say where this one ran.",
    );
  }
  return sameFolder(item.cwd, folder)
    ? { ...seen, outcome: "passed" }
    : notChecked("It passed, but in another folder than the task's.");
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
      return checkpoint.files.map(({ path }) =>
        folder === undefined ? path : `${folder}/${path}`,
      );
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
 * counts when its last run exited 0 in the task's own folder and nothing that may change files
 * ran after it. `evidence` is undefined for a task that ran in a linked environment.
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
  const laterRunIds = new Set<string>(evidence?.laterRuns.map((run) => run.id));
  const after = (evidence?.turnItems ?? []).filter(
    (item) => item.runId !== null && laterRunIds.has(item.runId),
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
    return checkOutcome(command, item?.type === "command_execution" ? item : undefined, evidence, {
      earlier: items.slice(0, Math.max(index, 0)),
      edited: lastEdit > index || after.some(isEdit),
      unknownCommand: [...items.slice(index + 1), ...after].some((other) => {
        if (other.type !== "command_execution" || other.toolNonExecutionKind !== undefined) {
          return false;
        }
        const ran = ranCommand(other.input);
        return !input.checks.includes(ran) && !READ_ONLY.test(ran);
      }),
    });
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
