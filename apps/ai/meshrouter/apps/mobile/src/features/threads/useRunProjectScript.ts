import type { EnvironmentProject } from "@meshrouter/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@meshrouter/client-runtime/state/shell";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@meshrouter/contracts/auth";
import type { ProjectScript } from "@meshrouter/contracts/project";
import {
  projectScriptCwd,
  projectScriptRuntimeEnv,
  projectScriptTerminalInput,
} from "@meshrouter/shared/projectScripts";
import { useMessages } from "gt-react-native";

import { uuidv4 } from "../../lib/uuid";
import { readEnvironmentScope } from "../../state/session";
import { useKnownTerminalSessions } from "../../state/use-terminal-session";
import {
  resolvePreferredThreadWorktreePath,
  stagePendingTerminalLaunch,
} from "../terminal/terminalLaunchContext";
import {
  buildTerminalMenuSessions,
  resolveProjectScriptTerminalId,
} from "../terminal/terminalMenu";

/** Runs a project script in the thread's terminal, then hands that terminal to `openTerminal`. */
export function useRunProjectScript(input: {
  readonly thread: EnvironmentThreadShell | null;
  readonly project: EnvironmentProject | null;
  readonly detailWorktreePath: string | null;
  readonly openTerminal: (terminalId: string) => void;
}) {
  const m = useMessages();
  const { thread, project } = input;
  const { sessions } = useKnownTerminalSessions({
    environmentId: thread?.environmentId ?? null,
    threadId: thread?.id ?? null,
  });
  const terminalSessions = buildTerminalMenuSessions(
    { knownSessions: sessions ?? [], workspaceRoot: project?.workspaceRoot ?? null },
    m,
  );

  return (script: ProjectScript) => {
    if (
      !thread ||
      !project?.workspaceRoot ||
      !readEnvironmentScope(thread.environmentId, AuthTerminalOperateScope)
    ) {
      return;
    }
    const terminalId = resolveProjectScriptTerminalId({
      existingTerminalIds: terminalSessions.map((session) => session.terminalId),
      ...(sessions === null || !readEnvironmentScope(thread.environmentId, AuthTerminalReadScope)
        ? { uniqueSuffix: uuidv4() }
        : {}),
      hasRunningTerminal: terminalSessions.some(
        (session) => session.status === "running" || session.status === "starting",
      ),
    });
    const worktreePath = resolvePreferredThreadWorktreePath({
      threadShellWorktreePath: thread.worktreePath ?? null,
      threadDetailWorktreePath: input.detailWorktreePath,
    });
    const location = { project: { cwd: project.workspaceRoot }, worktreePath };
    stagePendingTerminalLaunch({
      target: { environmentId: thread.environmentId, threadId: thread.id, terminalId },
      launch: {
        cwd: projectScriptCwd(location),
        worktreePath,
        env: projectScriptRuntimeEnv(location),
        initialInput: projectScriptTerminalInput(script.command),
        stopOnSettle: script.stopOnSettle ?? false,
      },
    });
    input.openTerminal(terminalId);
  };
}
