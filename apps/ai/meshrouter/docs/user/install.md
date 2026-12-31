# Install MeshRouter

MeshRouter runs coding agents on your computer and lets you control them from the Mac app, web app, or iPhone and Watch apps. Install MeshRouter on the computer where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a chat. You can launch MeshRouter first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

MeshRouter has no installer, desktop download or package. Run it from the source code: follow the [setup guide](https://github.com/yuvanshankar30/Mesh-Router/blob/main/docs/guides/meshrouter-setup.md).

These commands run in `apps/ai/meshrouter`, after `pnpm build`:

| Task                          | Command                                |
| ----------------------------- | -------------------------------------- |
| Start server and open web app | `pnpm start`                           |
| Start server without browser  | `node apps/server/dist/bin.mjs serve`  |
| Connect another device        | `node apps/server/dist/bin.mjs pair`   |
| See all commands              | `node apps/server/dist/bin.mjs --help` |
| Update                        | [Updating MeshRouter](./updating.md)   |

Where these docs show a `meshrouter` command, use `node apps/server/dist/bin.mjs` instead of `meshrouter`. The setup guide also shows how to keep a source installation up to date.

## Mobile app

The iPhone app, with the Watch app inside, is built from source too. It needs no website: add a computer to it with a pairing link ([Remote access](./remote-access.md)), or connect it to [your own website](https://github.com/yuvanshankar30/Mesh-Router/blob/main/docs/guides/web-app.md). Follow [Put MeshRouter on your iPhone and Apple Watch](https://github.com/yuvanshankar30/Mesh-Router/blob/main/docs/guides/install-iphone.md).

## Providers

Open **Settings → Providers**, select the computer, and enable the providers you use. Installation and sign-in always happen on the **computer**. The mobile app lists each account once for all your computers: tap one, then a computer, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the computers you choose. If Codex, Claude or Antigravity is missing on a computer, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when MeshRouter can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

- **Command**: If a CLI isn't on the computer's `PATH` (common with version managers), set **Command** in the provider's settings.
- **Updates**: Select an outdated provider and click **Update** (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during MeshRouter's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
MESHROUTER_CODEX_PROBE_TIMEOUT_MS=60000 MESHROUTER_CLAUDE_PROBE_TIMEOUT_MS=60000 pnpm start
```

| Provider     | Environment variable                       |
| ------------ | ------------------------------------------ |
| Codex        | `MESHROUTER_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `MESHROUTER_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `MESHROUTER_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `MESHROUTER_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `MESHROUTER_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `MESHROUTER_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `MESHROUTER_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `MESHROUTER_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `MESHROUTER_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `MESHROUTER_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how MeshRouter works.
- [Working with chats](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating MeshRouter](./updating.md): keep apps, servers, and providers up to date.
