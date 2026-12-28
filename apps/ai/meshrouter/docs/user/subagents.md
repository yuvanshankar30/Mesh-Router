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
2. The chat's own account, unless it is full. If you ask for another provider, your first account there.
3. If that one is full, nothing starts and the agent asks you. When another account of the same provider has usage left, the chat also shows **Use** and its name on web, desktop, and mobile. Tap it to send your choice to the agent. Older apps show a short message without the buttons; tell the agent which account to use.

To let tasks move by themselves, turn on **Switch accounts for helpers** in the phone's thread settings, or run **Let helpers switch to another account when one is full** from the command palette on web and desktop. A task then moves only to an account of the same provider that reports usage left and has the same model, and never to one billed per use.

An account that does not report its usage counts as unknown, not as free, so a task never moves to one by itself. To keep an account out of a project, turn it off for that project. This covers tasks delegated on the same machine, not new threads an agent launches or tasks on a linked machine. On a linked machine the agent also never picks an account that costs extra, such as an API account or one past its plan with paid use; it asks you which account to use.

The reason is kept with the task: hover over it on web and desktop, or open **Agents** on mobile.

## How many helpers a job can have

A job is one chat and everything its agents start below it. By default helpers can nest 3 levels deep and 8 can run at once in a job. A start past either limit is refused, and the agent is told which one. What you start yourself is never refused.

To change the limits, set `maxHelperDepth` (1 to 10) or `maxRunningHelpers` (1 to 100) in the server's `settings.json`.

These limits count only the helpers that MeshRouter starts. A provider's own subagents, such as Claude's, are not counted. Workflow steps are not counted either. A thread an agent launches directly on a linked computer needs a free place to start, but is not counted once it is running.

## Follow and manage subagents

- Expand the work duration and select a subagent to see its timeline. Use **Show more** to reveal the remaining agents in place and **Show less** to shorten the list. On mobile, tap the agent count beside the collapsed duration to open **Agents**.
- **Side panel vs. main view**: On web and desktop, subagents open as a tab in the right panel by default (`Cmd`/`Ctrl`-click or middle-click opens in the main view). Change the default in **Settings → Chat → Open subagents and side chats in**.
- **Stopping & archiving**: Pressing **Stop** on a parent thread also stops its delegated subagents. Wait for or cancel active delegated tasks before archiving the parent thread.
- **Deleting**: On web and desktop, open the subagent in the main view and choose **Delete** from its title menu. On mobile, touch and hold a finished subagent in **Agents** and choose **Delete**.
- **Permissions**: A delegated subagent can never exceed its parent thread's [permission mode](./permission-modes.md).
- **Read-only tasks**: "Read-only" is an instruction to the helper, not a lock. It can still write files. Its permission mode is what limits it.
- **Session type**: A delegated subagent starts as Normal, whatever its parent [works as](./session-types.md), unless the agent gives it a type. Under a parent in Plan it stays in Plan.
- **Checks**: Ask the parent agent to give a delegated task checks, such as "`pnpm test` must pass". The subagent runs each command under its own permission mode, and the parent gets one of three answers based on what MeshRouter recorded, not on what the subagent says:
  - **Verified**: the task finished and every check passed.
  - **Failed**: a check failed, or the task did.
  - **Unverified**: a check was not seen to run on its own, reported no exit code, or passed before a later edit. Tasks without checks and tasks on a linked machine are also unverified. This is not a failure.

  A check proves only that its command exited with code 0 in the subagent's shell. Edits made by a shell command after the check are not noticed.
- **PR watching**: Subagents cannot watch pull requests—the parent thread watches PRs instead.
- **Linked machines**: Delegating to a linked machine runs a regular thread on that host and wakes the parent when done; you can watch it live (read-only) without pairing directly ([Read a linked machine's threads](./remote-access.md#read-a-linked-machines-threads)).
