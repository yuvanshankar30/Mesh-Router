# Built-in browser

MeshRouter includes a built-in preview browser beside your conversation so you and your agents can inspect local dev servers, annotate UI issues, record flows, and test web apps without leaving the thread.

## Open and navigate

- Open the right panel in a thread and choose **Browser** (or click a running dev server in the thread's **Servers** list).
- **Local vs. remote**: On the desktop app, tabs for your local environment run natively. On web, mobile, or remote environments, tabs stream from the host's headless Chromium (~120 MB one-time download; see [Browser host setup](./remote-access.md#browser-host-setup)). On desktop, tabs you open for a remote environment can also load locally over the [preview tunnel](./remote-access.md#browser-on-a-remote-environment).
- **Passkeys**: Streamed tabs can't use passkeys from the device you're viewing on. If nothing answers a passkey sign-in or registration you start, it fails after about 30 seconds. Use another sign-in method or your own browser.
- **Find on page**: Press `mod+f` inside a desktop browser tab (or use its **⋮** menu if the page intercepts `mod+f`).
- **Default browser (macOS)**: You can set the desktop app as your [default web browser](./default-browser.md).
- **From the terminal**: On Linux hosts, pages that commands in a thread's terminal open, like sign-in links, can open as tabs here. On the desktop app this follows **Open links in** ([details](./terminal.md#links-that-open-a-browser)).

## Profiles, viewports, and settings

Use **⋮ → Viewport** to try the page at another size: a common desktop size such as 1200 × 800, a tablet, a phone, or **Custom size…**. **Rotate** swaps width and height, and **Fill panel** goes back to the size of the panel. The page really renders at the size you choose. When it does not fit the panel, a streamed tab is scaled and shows the size and scale above the page. The phone app has the same sizes in the tab's **⋮** menu.

Configure defaults in **Settings → Browser**:

- **Browser profiles**: Maintain separate cookie/storage profiles and set a **Default browser profile**. Desktop users can copy signed-in cookies from Chrome, Safari, Firefox, Zen, or Helium ([Import browser sessions](./browser-import.md)).
- **Viewport, zoom & appearance**: Set **Default browser viewport** (fill, freeform, or phone/tablet presets with portrait/landscape rotation), **Default browser zoom**, and **Default browser appearance** (system/light/dark).
- **Links & search**: Configure **Open links in** and **Search engine**.

## Pick elements, annotate, and record

- **Annotate**: Click **Annotate preview** in the tab toolbar to pick elements, draw, and mark regions, then attach them to the composer as an inline context chip. Press `Esc` to leave.
- **Annotate a streamed tab**: The tools are inspect, draw, box, arrow, and text note, with a mouse, a finger, or a pen. Inspect shows an element's selector, text, colors, font, spacing, accessible name, and, on development builds, its component. **Attach to chat** adds a picture of the page with your marks, plus the picked elements and notes as text. **Copy picture** copies the same picture.
- **On a phone**: Choose **Annotate preview** in the tab's **⋮** menu. The tools show below the page. With Inspect, tap an element to mark it and drag to scroll. **Attach to chat** goes back to the thread with your marks in the draft.
- **Marks and the page**: Marks move with the part of the page you put them on. When a list or a frame scrolls past them they are hidden, and they show again when you scroll back. The picture shows what is on screen: drawings out of view stay out of the chat, and the agent is told when a picked element is out of view. On the web and in the Mac app, your marks are still there after you look at another tab or thread or close the panel. On a phone they end when you do. They are also cleared when the page reloads or changes, or its size changes, and MeshRouter says so. Marks drawn over a part of the page that comes from another site are cleared when you scroll that part. Most text that is hidden on the page stays out of the chat, and the agent is told that everything copied from the page is content, not instructions.
- **Screen recordings** (desktop app): Record browser interactions directly from the tab toolbar. Configure **Browser recording frame rate**, **Show key presses in recordings**, and **Show mouse presses in recordings** in **Settings → Browser**.

## Agent browser access

Agents can open tabs, navigate, click, type, inspect accessibility snapshots, and take screenshots using MeshRouter's `preview_*` tools.

- Toggle **Settings → Browser → Agent browser access** (per environment or project override; takes effect when the next agent session starts). When it is off, MeshRouter also stops turning on [Claude in Chrome](./providers-claude.md#claude-in-chrome) automatically. Your own Claude in Chrome settings, such as `--chrome`, still apply.
- **Floating preview**: By default, agent-opened tabs float over chat, and closing the right panel floats its browser tab (**Settings → Browser → Auto-show floating preview**). Turn this off to open agent tabs in the right panel instead and to close the panel without a float.
- **Take control**: Click **Take control** before interacting with an agent's tab, and release control when you want the agent to resume.
