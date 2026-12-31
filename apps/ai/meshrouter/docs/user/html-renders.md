# Visual replies and MCP apps

Agents can render self-contained HTML visuals (charts, diagrams, tables, image collages, mockups) and interactive MCP Apps inline in a chat on web, Mac, and mobile.

## Visual replies (HTML renders)

Ask an agent for a visual (e.g. "show this as a chart" or "make a collage of these screenshots"). The rendered page appears above the agent's reply, adapts to your light/dark theme, and runs sandboxed away from your MeshRouter session.

- **Find in chat** searches the text saved when a visual is published. It jumps to the matching visual and outlines it. You cannot search visuals published before this version or on a computer without the headless browser.
- **Local images**: Embedded when published so they stay intact even if the original files move or are deleted. Only chats with Full access can reference a local image by path; other chats embed it as a `data:` URI.
- **Preview browser**: Before publishing, agents verify their visual with MeshRouter's bundled headless Chromium (~120 MB one-time download, shared with [remote browser tabs](./remote-access.md#browser-setup)).
- **Network restrictions**: Previews can load public CDN assets but block private/local-network IPs. If Clash/Mihomo fake-IP DNS causes CDN loads to fail, inline the resource, add the host to `fake-ip-filter`, or switch proxy DNS to `redir-host`.

## MCP apps

MCP servers supporting the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard render interactive UIs directly below their tool calls (supported on Codex and Claude Code 2.1.301+ on up-to-date MeshRouter servers).

- **Safety**: MeshRouter asks before an MCP app runs non-read-only server tools, posts messages to the chat, opens links (mobile), or saves files. Navigating away from its own page stops the app.
- **Session requirement**: Apps remain viewable after a turn ends, but interacting with them requires the chat's agent session to be running.
- **Full screen**: Expand an app full screen and press `Esc` (or the corner button) to return to the chat.
