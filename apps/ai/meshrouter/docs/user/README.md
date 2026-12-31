---
slug: index
---

# MeshRouter User Guide

Welcome to MeshRouter. This guide explains how MeshRouter works, what you need before starting, what to expect, and where to find documentation for every feature.

## How MeshRouter works

MeshRouter is an open-source control plane for coding agents. It gives the coding agents already installed on your computer one interface in a **web browser**, a **Mac app**, and on **iPhone and Apple Watch**.

To install it, use the [MeshRouter guides](../../../../../docs/README.md). `meshrouter.example.com` in these pages stands for [your own website](../../../../../docs/guides/web-app.md). Many pages are older than MeshRouter, so some name things that MeshRouter doesn't offer, such as Android or a Windows and Linux desktop app.

![The Mac app, a web browser, and the iPhone and Watch connect to the MeshRouter server on your computer, which drives the coding agents installed there; agents talk directly to your provider](./images/how-it-works.svg)

### Core concepts

- **Computer vs. clients**: A MeshRouter **server** runs on the computer that holds your code and provider CLIs (your laptop, desktop, workstation, or VPS). Your Mac app, browser, and phone are **clients** connected to one or more computers.
- **MeshRouter is not a harness on its own**: It drives the agent harnesses you already have—Claude Code, Codex, Grok Build, Google Antigravity, OpenCode, Kiro, Pi, Muse Code, fx, or any [ACP](./providers-acp.md) agent. You can switch providers or models mid-thread and even let one agent delegate tasks to another.
- **Projects**: A project points to a folder on a computer (a single Git repo, a [multi-repo folder](./multi-repo-projects.md), or a plain folder). You can also start scratch chats [without a project](./thread-sidebar.md#start-without-a-project).
- **Chats & Worktrees**: Each task gets its own **chat**. Run a chat in the project's main checkout, or choose **New worktree** to give it an isolated Git branch and working directory so multiple agents can work in parallel without stepping on each other.
- **Permission modes**: Control per chat whether an agent asks before acting (**Supervised**), auto-approves file edits (**Auto-accept edits**), uses provider auto-review (**Auto**), or runs without prompts (**Full access**).

## Prerequisites and expectations

- **Bring your own subscription or API keys**: MeshRouter does not resell tokens. You need at least **one installed, authenticated provider** on that computer before starting a chat (Codex, Claude and Google Antigravity can be installed and signed in from MeshRouter).
- **Code stays on your computer**: Your agents send code and prompts from your computer to your chosen provider. There are no MeshRouter servers. If you use your own website, what you type and see there passes through your own Cloudflare account.
- **Your computer must stay awake**: Your phone and `meshrouter.example.com` are remote controls. If that computer sleeps or shuts down, agents pause until it wakes. Use the [background service](./background-service.md) for always-on computers.
- **Git is optional but unlocks the best features**: Branching, isolated worktrees, turn diffs, and one-click PRs require a Git repository (and a signed-in host CLI or token for PRs/issues).
- **No local-model focus**: MeshRouter is designed for frontier coding agents (though OpenAI-compatible local endpoints like Ollama can be used for lightweight [text generation](./text-generation.md) like chat titles).
- **Device vs. computer settings**: Appearance, keybinding preferences, and saved PR views live per device; provider configs, chat rules, worktree cleanup, and scheduled tasks live on each computer (with per-project overrides).

## Quickstart

1. **Install MeshRouter** on the computer where your agents will run ([Install MeshRouter](./install.md)).
2. **Set up at least one agent** via the [Welcome page](./welcome-page.md) or **Settings → Providers** (for example, `claude auth login` or `codex login`).
3. **Open or clone a project** and start a chat ([Working with chats](./thread-sidebar.md)).
4. **Optional: connect your phone or another computer**: [Set up your own website](../../../../../docs/guides/web-app.md).

---

## Documentation index

### Getting started

- [Install MeshRouter](./install.md) — Commands for a source install, and provider setup.
- [Back up and restore your chats](./backup-and-restore.md) — `meshrouter backup` and `meshrouter restore`, and what is left out.
- [Welcome page](./welcome-page.md) — First-run setup and importing existing Claude, Codex, and Pi sessions.
- [FAQ](./faq.md) — Common questions on pricing, subscriptions, privacy, limits, and troubleshooting.
- [Chats from older MeshRouter versions](./thread-migration.md) — V1 → V2 database migration and recovery backups.

### Everyday workflow

- [Working with chats](./thread-sidebar.md) — Starting chats, scratch chats, pinning, settling, snoozing, archiving, and side chats.
- [Messages and context](./composer.md) — Composer formatting, attachments, queueing/steering, `@` threads/models, `#` PRs, `/goal`, stash, and rewind.
- [Chat types](./session-types.md) — Plan, Implement, Research, Orchestrate, or your own instructions for what a chat works as.
- [Permission modes](./permission-modes.md) — Supervised, Auto-accept edits, Auto, Full access, push-hook prompts, and provider differences.
- [Diffs and workspace files](./diffs.md) — Turn diffs, branch comparisons, commits view, file editor, and inline review comments.
- [Source control](./source-control.md) — GitHub, GitLab, Forgejo/Gitea, Bitbucket (Cloud and Data Center), Azure DevOps, GitCafe, Cursor Origin, Linear and Jira issues, PR review guides, stacks, and PR watching.
- [Activity log](./activity-log.md) — Inspecting tool calls, hiding work logs / Zen mode, and screen reader announcements.
- [Subagents and delegation](./subagents.md) — Parallel MeshRouter-delegated and provider-native subagents.
- [Context in portable handoffs](./portable-handoffs.md) — How chat context transfers across provider switches and forks.
- [Files in question answers](./question-attachments.md) — Attaching files and images when answering agent questions.
- [Terminal](./terminal.md) — Integrated terminals, scrollback limits, custom shells, and fish config.

### Workspace tools & media

- [Built-in browser](./browser.md) — Preview tabs, profiles, viewports, element picker, annotations, and agent browser access.
- [Devices](./devices.md) — Live iOS Simulators, Android Emulators, physical Android devices, SSH device hosts, and Simlock pools.
- [Visual replies and MCP apps](./html-renders.md) — Inline HTML charts/diagrams/mockups and interactive MCP Apps.
- [Voice input](./voice-input.md) — Dictation on iPhone, Apple Watch, the web and the Mac app.
- [Prompt links](./prompt-links.md) — Shareable prefilled draft links and chat links.

### Projects, automation & customization

- [Settings and project overrides](./project-settings.md) — Scope inheritance, pinning/archiving projects, worktree cleanup, scheduled tasks, and webhooks.
- [Project configuration (`meshrouter.json`) and actions](./project-file.md) — Checked-in repo config, setup/dev/settle scripts, and schema reference.
- [Projects with several repositories](./multi-repo-projects.md) — Multi-repo folders, external folders, submodules, and custom worktree layouts.
- [Workflows](./workflows.md) — Durable multi-stage TypeScript workflows (Labs) with schedules, webhooks, and approvals.
- [Text generation models](./text-generation.md) — Fast/cheap API models for titles, commits, and PR descriptions.
- [Plugins, MCP servers and skills](./tools.md) — The Plugins page, adding MCP servers for every agent, and hiding skills.
- [Appearance and themes](./appearance.md) — Built-in themes, custom palettes/CSS, background images, LaTeX math, and computer themes.
- [Keybindings](./keybindings.md) — Shortcuts, `keybindings.json` syntax, `when` conditions, and hardware keyboards.
- [Keyboard focus](./keyboard-focus.md) — Full keyboard workspace navigation (`F6`, sidebar, and settings).

### Providers

- [API providers](./api-providers.md) — Run Claude Code, Codex or Pi on an API key: OpenRouter, OpenAI, Gemini, open-model hosts, local servers, or your own address.
- [Codex](./providers-codex.md) — ChatGPT sign-in, multiple CLI accounts, image generation, async questions, Daybreak.
- [Claude](./providers-claude.md) — Multi-account `CLAUDE_CONFIG_DIR`, idle compaction, skills, MCP OAuth, Claude in Chrome, CLIProxyAPI.
- [Grok Build](./providers-grok.md) — SDK sign-in, existing chats, MCP/plugins, and permissions.
- [Antigravity](./providers-antigravity.md) — Managed runtime, Google/Vertex sign-in methods, skills, and quotas.
- [OpenCode](./providers-opencode.md) — OpenCode 1.x/2.x, local vs. external servers, compaction, and approvals.
- [Kiro](./providers-kiro.md) — Kiro CLI V3, custom agents, and permissions.
- [Pi](./providers-pi.md) — Pi setup, extensions, thinking/speed tiers, and folder trust.
- [Muse Code](./providers-muse.md) — Muse CLI, `META_API_KEY`, and limitations.
- [fx](./providers-fx.md) — fx backends, effort, skills, and permissions.
- [GitHub Copilot](./providers-copilot.md) — Copilot CLI sign-in, context window, permissions, and moving from ACP.
- [ACP providers](./providers-acp.md) — ACP Registry agents and local ACP commands.

### Remote, mobile & integrations

- [Remote access](./remote-access.md) — LAN and Tailscale pairing, several routes to one computer, load balancing, and linked computers.
- [Mobile notifications](./mobile-notifications.md) — Phones get no alerts yet; what the widget shows.
- [Home Screen widgets](./home-screen-widgets.md) — Phone widgets that agents build from your data, refreshed by scheduled tasks.
- [Guest links](./guest-links.md) — Sharing a live chat with a teammate in their browser (no account needed).
- [Outside agents](./outside-agents.md) — Connecting Claude Code, Codex, ChatGPT, or bots to MeshRouter over MCP, plus `meshrouter thread` scripting.
- [Secrets](./secrets.md) — 1Password CLI references and private in-thread agent secret cards.
- [1Password service account](./secrets-1password-service-account.md) — Headless 1Password setup with a service account token.
- [1Password Connect](./secrets-1password-connect.md) — Headless 1Password setup with a Connect server.

### Operations, monitoring & admin

- [Running MeshRouter in the background](./background-service.md) — Background user service, `service.env`, Linux OOM protection, and `meshrouter doctor`.
- [Updating MeshRouter](./updating.md) — Updating servers, providers, Stable/Nightly tracks, and restart continuation.
- [Usage and limits](./usage.md) — Token/cost tracking, custom model pricing, pooled subscription quotas, CLIProxyAPI hubs, and HTTP quota sources.
- [Maintenance, power, and diagnostics](./diagnostics.md) — Background activity profiles, keep awake, Diagnostics UI, and `meshrouter trace`.
- [CLI reference (`meshrouter`)](./cli.md) — Complete overview of `meshrouter` subcommands.
- [Product usage data and diagnostics](./telemetry.md) — Telemetry opt-outs, agent feedback, mobile diagnostics, and OTLP export.
- [Triage an issue](./triage.md) — Letting an agent investigate a MeshRouter bug and draft an issue.
- [Managed policy](./managed-policy.md) — Computer-wide enterprise configuration via JSON, macOS profiles, and Windows GPO/registry.
- [Open source licenses](./open-source-licenses.md) — Viewing third-party license notices in the app.
