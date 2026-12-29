# Session types

A session type tells the agent what kind of work a thread is for. It gives the agent a short set of instructions, on top of your own messages and your project's rules. A thread is **Normal** until you choose something else, and Normal adds nothing.

## Choose one

- **Web and desktop**: open the model picker in the composer and use **Works as** in its bottom row.
- **Mobile**: tap the model in the composer, then **Works as** under **Options**. It is there for a new thread too.

The choice belongs to the thread. You can change it at any time, and the next turn uses it. When it isn't Normal, its name shows beside the model.

New threads and forks start as Normal. A subagent doesn't take over the type of its parent thread. The agent can give it one of its own when it [delegates a task](./subagents.md).

**Plan** is the exception. While a thread is in Plan, the subagents it starts are in Plan too, and the picker shows that. If the agent gives such a subagent another type, it gets those instructions as well, but is still told only to plan. How firmly that holds depends on the subagent's provider: one without a plan mode of its own gets Plan as instructions only, even when its parent runs in a real plan mode ([see below](#what-each-one-does)).

You don't see **Works as** when the thread's server is older than this feature.

## What each one does

| Type            | What the agent does                                                                                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Normal**      | Works as it always does. Nothing is added.                                                                                                                                                                                                                |
| **Plan**        | Looks around, asks what it needs to know and writes a plan. It doesn't start on the work until you change the type.                                                                                                                                       |
| **Implement**   | Makes the smallest change that does the job, tests it, and reports what it did and didn't check.                                                                                                                                                          |
| **Research**    | Agrees on the question, reads the original sources and checks key claims in a second one. The answer comes first, with links, and says what is confirmed, likely and unknown. It doesn't change code unless you ask.                                      |
| **Orchestrate** | Splits a big job between subagents, gives each a full brief, checks every result itself and reports. It asks you before it merges, deploys, deletes, spends or messages anyone. It follows your project's `docs/guides/orchestration.md` if there is one. |

These are instructions, not limits. An agent usually follows them, but they don't stop it from running a command. To control what it may do, use [permission modes](./permission-modes.md).

**Plan** goes further where the provider has a plan mode of its own, such as Claude and Codex: the thread runs in that mode. OpenCode 1.x runs its own **Plan** agent, unless you picked another agent. Kiro, Muse Code, Pi, fx and Antigravity get the instructions only.

**Ultracode** is a separate Claude setting. You can use it with any type.

## Add your own

Write a Markdown file and put it in one of these folders:

- `~/.t3/session-types/` on the computer that runs the thread, for all your projects.
- `.t3/session-types/` in a project's main folder, for that project. Commit it to share it with your team.

The next time you open the picker, it is in the list. There is no restart. With no files, you see only the built-in types.

The file starts with a short header, and the rest is what the agent is told:

```markdown
---
name: Code review
description: Reads a change twice and lists real problems.
---

Review the change. Do not edit files.

1. Read the whole diff once to understand it, then again to look for problems.
2. For each problem, give the file and line, what goes wrong, and an example that shows it.
3. Leave out style remarks that a formatter would fix.

Put the worst problem first. If you find none, say so, and say what you did not check.
```

- `name` is what the picker shows. Without it, the picker shows the file name.
- `description` is the line under the name. You can leave it out.
- The text can be up to 32 KB. Short works better, because it is sent along with the thread.

A change to the file counts from the next turn. If you remove or rename a file that a thread uses, the picker says that it wasn't found, and the thread works as Normal.

The picker also names a file it can't use, which folder it came from, and why, for example when the header isn't valid.

A project's files come from its repository, like `AGENTS.md`. Read them before you choose one from a project you don't know.
