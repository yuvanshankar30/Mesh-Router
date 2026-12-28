# FAQ

## Is MeshRouter a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. MeshRouter drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use MeshRouter instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `t3 up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use MeshRouter with my Claude Code subscription?

Yes.

## How much does MeshRouter cost?

Nothing. You pay your own model/agent providers. You can also self-host or use LAN/Tailscale.

## Can I fork or redistribute MeshRouter?

Yes, for the source code. The [MIT License](https://github.com/yuvanshankar30/Mesh-Router/blob/main/apps/ai/meshrouter/LICENSE) covers source code only—not T3 Code's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with T3 Tools, Inc. See [TRADEMARK.md](https://github.com/yuvanshankar30/Mesh-Router/blob/main/apps/ai/meshrouter/TRADEMARK.md).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in MeshRouter drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update MeshRouter](./updating.md) on the machine running your agents.

## How do I use MeshRouter remotely?

Your agents run wherever the MeshRouter server runs (desktop, server, or VPS). Run `t3 up` on that machine and connect via LAN, Tailscale, or [meshrouter.example.com](https://meshrouter.example.com). See [Remote access](./remote-access.md).

## How do I use MeshRouter on my phone?

Build the iPhone app from source and connect it to your computer with a pairing link. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Will I get banned for using my subscription?

No. MeshRouter stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

MeshRouter intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans: a chat stays on the account you gave it. The one exception is a new delegated task, which can start on another of your accounts when the chat's own is full ([Which account a task uses](./subagents.md#which-account-a-task-uses)). Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), MeshRouter can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Pick a provider, paste its key, and choose Claude Code or Codex to run it (your subscription setup stays untouched). See [API providers](./api-providers.md).

## Does MeshRouter support local models?

No. MeshRouter focuses on frontier coding agents.

## Does my code go to MeshRouter's servers?

No. Code and prompts go directly from your machine to your chosen provider.

By default, MeshRouter sends usage events with hashed IDs, provider and model names, token counts and timings. A custom model name is replaced by a label. Connection diagnostics are also on. Choose **Off**, **Minimal** or **Full** in **Settings → General → Privacy & telemetry** in the web or desktop app, or set `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` on the host. The mobile app's own crash reports and connection traces have separate switches in **Settings → About MeshRouter → Diagnostics**. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `t3` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Command** in **Settings → Providers** if needed.
