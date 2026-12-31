# Muse Code

Run [Muse Code](https://dev.meta.ai/docs/muse-code) on the computer that runs MeshRouter. Muse Code is disabled by default.

## Set up Muse Code

1. Install Muse Code on that computer.
2. Open **Settings → Providers**, select the computer, enable **Muse Code** (set **Command** if not on `PATH`), and refresh provider status.
3. Choose **Sign in**. It runs `muse login` in a terminal inside MeshRouter.

> Note: Provider status does not verify login—if you are signed out, turns fail until you sign in.

- **API key**: MeshRouter ignores an inherited `META_API_KEY`. To bill an instance via API key instead of `muse login`, add `META_API_KEY` in that instance's **Environment variables** (overrides the saved login).
- **Multiple instances**: Instances on the same computer share `muse login` unless given their own `META_API_KEY`.
- **Updates**: In-app updates work when MeshRouter recognizes the Muse launcher; otherwise update Muse on that computer manually.

## Models, permissions, and limitations

- **Models**: Reported by Muse on that computer (refresh provider status after config changes). If a listed model fails with an access error, pick another or add an allowed ID under **Custom models**.
- **Permission modes**: **Supervised** asks before commands and edits; **Auto** uses Muse's own reviewer; **Full access** runs without approval prompts. **Auto-accept edits** is unavailable.
- **Skills**: Muse loads its own skills (`muse skills` on that computer); they do not appear in the composer's `$` menu.
- **Forks & rewind**: Forking starts a new session with copied chat context; chat rewind is not supported.
- **MeshRouter tools**: Muse can use MeshRouter's MCP tools when reachable (turns continue without them if unavailable).
