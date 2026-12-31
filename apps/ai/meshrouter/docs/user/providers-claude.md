# Claude

MeshRouter drives your Claude Code installation, login, skills, and plugins.

## Set up Claude Code

Click **Set up** next to Claude Code on the Welcome page, or open Claude Code in **Settings → Providers**. MeshRouter installs Claude Code with Anthropic's installer if it is missing, then starts Claude Code's own sign-in.

- Sign-in happens at claude.ai in your browser. MeshRouter never asks for your Claude password.
- **Another device**: claude.ai shows a code after you sign in. Paste it into MeshRouter.
- **Sign-in method**: Choose **Claude subscription** or **Anthropic Console**.
- **Sign-in end**: With [usage access](./usage.md) allowed, MeshRouter warns up to 7 days before a known subscription sign-in expiry. If the sign-in cannot renew itself, MeshRouter warns a day before it ends. Sign in again on that computer to renew it.
- You can still run `claude auth login` yourself, or choose **Do it in a terminal instead**. See [provider setup](./install.md#providers).

## Multiple accounts and presets

To add another Claude account, open the model picker in a chat, select Claude, then **Account → Add account** (or **+**) and choose **Claude** again. On a phone, open **Settings → Providers → Add provider**. Then sign in there. Leave **Config folder** empty and MeshRouter gives the new account a folder of its own. It shares your skills, commands, agents and `CLAUDE.md`, but not the sign-in, settings, plugins, MCP servers or chat history.

To use an account that is already signed in elsewhere, such as one in `~/.claude_personal`, set **Config folder** to that folder. To make a new one share your first account's folder instead, clear **Config folder** in its settings on a phone; both then use one sign-in. Always use `CLAUDE_CONFIG_DIR` rather than `HOME` in a terminal so system keychain paths stay intact.

To sign out or switch the sign-in of an account, choose **Account → Manage account**. The same window renames the account, sets its color or removes it. After a removal its folder and saved sign-in stay on the server, so **Sign out** first if you don't want the sign-in there.

- Existing threads can only switch between Claude instances sharing the same config directory.
- Put API keys and endpoint overrides in **Environment variables** (not **Launch arguments**).
- Paths in `--settings` and `--append-system-prompt-file` expand `~` to the server's home directory; other relative paths resolve from the thread's workspace.

## Compact long conversations

- **Auto-compact threshold**: Set **Auto-compact after** (`100000`–`1000000` tokens) in the Claude instance settings to trigger summarization earlier without changing the model's context window.
- **Background compaction** in the phone app's **Settings → Labs** lets MeshRouter prepare a summary on a copy of the conversation. Each summary [counts toward Claude usage](https://code.claude.com/docs/en/settings-reference#precomputecompactionenabled), even if you never use it. Set `"precomputeCompactionEnabled": false` in Claude's settings to skip background summaries while keeping automatic and manual compaction. While a server the agent started is running, such as a dev server or a database, Claude compacts the conversation in place, because switching to the copy would stop that server.
- **Manual compaction**: Send `/compact` in chat.
- **Idle compaction (>200k tokens)**: Configure **Settings → Providers → Advanced → Compact idle threads** (overridable per instance):
  - **When you return** (default): Shows a **Compact** chip next to Send once Claude's prompt cache expires (~1 hour on subscriptions, 5 min on API/Bedrock/Vertex). Click it to switch to **Keep** if you want full history.
  - **Before the cache expires (beta)**: Automatically sends `/compact` shortly before the cache expires while history is still cached (falls back to **When you return** if missed).
  - **Never**: Disables idle compaction prompts.
  - **Scheduled tasks**: After a task continues a thread, MeshRouter sends `/compact` right away when the next scheduled run in the same conversation comes after the cache expires. Runs started by a webhook do not trigger this. **Never** turns this off.

## Steering, usage limits, and tasks

- **Steering**: When you steer, MeshRouter immediately asks Claude to move eligible shell commands and subagents to the background. Claude can then read your message while the work continues. Other tools may need to finish first. If Claude exits or drops the message, MeshRouter queues it for the next turn.
- **Usage limits**: Mid-turn limit hits display the window and reset time; Claude holds the turn until reset, or you can stop and resume later.
- **Task lists**: Add `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in the instance's **Environment variables** to show Claude's task list progress in web and Mac threads.
- **Auto mode**: Uses Claude Code's native auto mode (disabled if `disableAutoMode` is set in Claude's managed, user, or project settings). See [Permission modes](./permission-modes.md).

## Skills and MCP sign-in

- **Skills**: Loaded from `<CLAUDE_CONFIG_DIR>/skills`, the project's `.claude/skills` (config dir wins on name collisions), and enabled Claude plugins (e.g. `plugin:review`). Invoke via `$`. Send `disable-model-invocation` skills one per message.
- **MCP OAuth**: When a Claude MCP server needs sign-in, open the phone app's **Settings → Tools**, select **Sign in** next to the server, approve in your browser, and paste the final redirect URL into MeshRouter (**Finish sign-in**). Connectors added on `claude.ai` authenticate there instead.

## Claude in Chrome

When the [Claude in Chrome extension](https://code.claude.com/docs/en/chrome) is installed in a common Chrome, Edge, Brave, or other Chromium browser profile on the machine that runs Claude, new Claude sessions start with Claude in Chrome on. Ask Claude to use your browser when a task needs your signed-in sites. Claude still uses MeshRouter's own browser for normal preview work.

- You need a direct Anthropic `/login` plan. The extension must be on and signed in to the same Claude account. Claude Code keeps Chrome off for API keys, `setup-token`, Bedrock/Vertex, WSL, and organizations that block it. The first connection can ask you to restart your browser.
- MeshRouter looks for the extension only on the machine that runs Claude. Claude Code picks the browser it connects to.
- If MeshRouter does not find your browser profile, add `--chrome` to **Launch arguments**.
- To turn it off, add `--no-chrome` to **Launch arguments**. You can also set `CLAUDE_CODE_ENABLE_CFC=0` in the instance's **Environment variables** or in your user or managed Claude settings. Or turn off **Enabled by default** in Claude Code's `/chrome` menu.
- Turning **Agent browser access** off only stops MeshRouter from turning it on automatically. Your explicit Claude in Chrome settings still apply. Project settings cannot turn it on.
- Claude acts on sites under your normal Claude permissions. Your permission mode and rules decide when it asks first.

## OpenRouter and local routers

To run Claude Code on an API key from OpenRouter, Anthropic, another provider, or a local server such as LM Studio or Ollama, see [API providers](./api-providers.md).

**CLIProxyAPI**: To keep Claude's prompt cache working through a [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) hub:

1. Add the name in `OLD_CLAUDE_ENTRYPOINT`, in [`legacyNames.ts`](../../packages/contracts/src/legacyNames.ts), to `upstream.claude.header-defaults.native-entrypoints` in the hub's config. MeshRouter sends the same name as before, so a hub that has it needs no change. Without it, the hub rewrites MeshRouter's requests, and a thread can write most of its conversation to the cache again.
2. Then add `ENABLE_PROMPT_CACHING_1H=1` to the Claude instance's **Environment variables**. Without it, the cache lasts 5 minutes instead of 1 hour.
