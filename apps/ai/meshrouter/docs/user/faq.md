# FAQ

## Is MeshRouter a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. MeshRouter drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use MeshRouter instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Use it from anywhere**: Your agents run on your computer. You steer them from a browser, a Mac, an iPhone or an Apple Watch.
- **Native iPhone app**: Approve steps, review PRs, and steer threads from your phone.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use MeshRouter with my Claude Code subscription?

Yes.

## How much does MeshRouter cost?

Nothing. You pay your own model/agent providers. If you set up [your own website](../../../../../docs/guides/web-app.md), its domain and hosting are yours to pay too.

## Can I fork or redistribute MeshRouter?

Yes, for the source code. The [MIT License](https://github.com/yuvanshankar30/Mesh-Router/blob/main/apps/ai/meshrouter/LICENSE) covers source code only—not T3 Code's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with T3 Tools, Inc. See [TRADEMARK.md](https://github.com/yuvanshankar30/Mesh-Router/blob/main/apps/ai/meshrouter/TRADEMARK.md).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in MeshRouter drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update MeshRouter](./updating.md) on the machine running your agents.

## How do I use MeshRouter remotely?

Your agents run wherever the MeshRouter server runs. To reach it from anywhere, [set up your own website](../../../../../docs/guides/web-app.md) with your own Google sign-in. There is no website run by MeshRouter. On your own network, you can also pair a browser directly: see [Remote access](./remote-access.md).

## How do I use MeshRouter on my phone?

[Set up your own website](../../../../../docs/guides/web-app.md), then [build and install the iPhone app](../../../../../docs/guides/install-iphone.md) with a free Apple ID. In the app, tap **Scan code** or **Paste code** and use a code from **Devices** on your website. The phone never asks for Google. It is a remote control: your computer runs the agents and must stay on. There is no Android app.

## Will I get banned for using my subscription?

We can't promise anything for your provider. MeshRouter runs the provider's own agent with your own sign-in, and each provider decides what its plans allow. Check its terms if you are unsure.

## Can I add a bunch of accounts for one provider?

MeshRouter intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans: a chat stays on the account you gave it. The one exception is a new delegated task, which can start on another of your accounts when the chat's own is full ([Which account a task uses](./subagents.md#which-account-a-task-uses)). Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), MeshRouter can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Pick a provider, paste its key, and choose Claude Code or Codex to run it (your subscription setup stays untouched). See [API providers](./api-providers.md).

## Does MeshRouter support local models?

No. MeshRouter focuses on frontier coding agents.

## Does my code go to MeshRouter's servers?

No. There are no MeshRouter servers. Your agents send code and prompts from your computer to the provider you chose. If you set up your own website, what you type and see there passes through your own Cloudflare account.

MeshRouter sends no usage data unless you set up a service of your own to receive it. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes, in the browser, the Mac app, the iPhone app and on Apple Watch. The iPhone app also has a dictation keyboard for other apps. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

The server and the web app are built from source on all three. The desktop app is for Mac only (macOS 15 or later on Apple silicon). Windows users can also run agents inside WSL. See the [setup guide](../../../../../docs/guides/meshrouter-setup.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Command** in **Settings → Providers** if needed.
