# Subagents and delegation

MeshRouter supports running parallel agents—either spawned natively by a provider or delegated through MeshRouter's orchestration tools—so a parent thread can split up research, implementation, or reviews across models, worktrees, or machines.

## Two kinds of subagents

| Type                              | How it starts                                                                                                                                                        | Interactive?                                | Where approvals go                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------- |
| **MeshRouter-delegated subagent** | Agent calls `delegate_task` (supports choosing another provider/model, an isolated git worktree, or a [linked machine](./remote-access.md#link-another-environment)) | Yes—has its own composer                    | In the child thread (and surfaced via parent)            |
| **Provider-native subagent**      | Spawned internally by Claude, Codex, Grok Build, GitHub Copilot, Antigravity, fx, or Pi                                                                              | Read-only—message the parent thread instead | Bubbles up to the parent thread with the subagent's name |

> Tip: Type `@` and part of a model name (such as `@opus` or `@opus:opencode`) in your prompt to tell the agent which model to delegate to without changing the current thread's model.

For how to split a job well, with a good and a bad example brief, see the [orchestration guidelines](../../../../../docs/guides/orchestration.md).

## Which account a task uses

When an agent delegates a task on the same machine, the account is chosen in this order:

1. The account you name. It is never replaced, even when it is full.
2. The chat's own account, unless it is full.
3. Another account of the same provider that reports usage left and has the same model.
4. If there is none, nothing starts and the agent asks you.

An account that does not report its usage counts as unknown, not as free, so a task never moves to one by itself. To keep an account out of a project, turn it off for that project.

The reason is kept with the task: hover over it on web and desktop, or open **Agents** on mobile.

## Follow and manage subagents

- Expand the work duration and select a subagent to see its timeline. Use **Show more** to reveal the remaining agents in place and **Show less** to shorten the list. On mobile, tap the agent count beside the collapsed duration to open **Agents**.
- **Side panel vs. main view**: On web and desktop, subagents open as a tab in the right panel by default (`Cmd`/`Ctrl`-click or middle-click opens in the main view). Change the default in **Settings → Chat → Open subagents and side chats in**.
- **Stopping & archiving**: Pressing **Stop** on a parent thread also stops its delegated subagents. Wait for or cancel active delegated tasks before archiving the parent thread.
- **Deleting**: On web and desktop, open the subagent in the main view and choose **Delete** from its title menu. On mobile, touch and hold a finished subagent in **Agents** and choose **Delete**.
- **Permissions**: A delegated subagent can never exceed its parent thread's [permission mode](./permission-modes.md).
- **Session type**: A delegated subagent starts as Normal, whatever its parent [works as](./session-types.md), unless the agent gives it a type. Under a parent in Plan it stays in Plan.
- **Checks**: Ask the parent agent to give a delegated task checks, such as "`pnpm test` must pass". The subagent runs each command under its own permission mode, and the parent gets one of three answers based on what T3 Code recorded, not on what the subagent says:
  - **Verified**: the task finished and every check passed.
  - **Failed**: a check failed, or the task did.
  - **Unverified**: a check was not seen to run on its own, reported no exit code, or passed before a later edit. Tasks without checks and tasks on a linked machine are also unverified. This is not a failure.

  A check proves only that its command exited with code 0 in the subagent's shell. Edits made by a shell command after the check are not noticed.
- **PR watching**: Subagents cannot watch pull requests—the parent thread watches PRs instead.
- **Linked machines**: Delegating to a linked machine runs a regular thread on that host and wakes the parent when done; you can watch it live (read-only) without pairing directly ([Read a linked machine's threads](./remote-access.md#read-a-linked-machines-threads)).
