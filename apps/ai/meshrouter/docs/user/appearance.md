# Appearance and themes

Customize MeshRouter's theme, light/dark appearance, math rendering, motion, and custom CSS. Appearance settings are saved per device or browser.

## Switch themes and appearance

- **Web and Mac**: Open the command palette and run **Change theme** to choose a theme and light, dark, or system mode.
  - Open theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette.
- **Mobile**: Open **Settings → Appearance**. Mobile uses its own themes and text/code/terminal preferences and does not follow computer themes.

## Composer context

Git-backed projects show branch and worktree controls below the composer before the first message. The **Composer context** setting keeps those controls visible after the chat starts. This build has no page for that setting.

## Math

Turn on **Render math** (per device) to render LaTeX in agent replies and Markdown previews: in the phone app it is under **Settings → Appearance**. The website has no page for it.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. The composer and sent prompts do not typeset math.

## Motion

Sidebars, the right panel, and the terminal drawer open immediately by default. The **Panel animations** setting (0–400 ms) turns transitions on, unless OS reduced motion is enabled. This build has no page for that setting.

## Custom themes

On web and Mac, run **Toggle theme editor** from the command palette to edit a palette, import a MeshRouter or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `meshrouter theme set rose` on that computer or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same computer as MeshRouter in **Full access** mode can restyle MeshRouter for you (for example, "give MeshRouter a solarized theme"). It publishes a [computer theme](#computer-themes) and switches connected web and Mac windows to it. Ask the agent to switch back to a built-in theme to undo. It can also arrange chat rows in the sidebar and the mobile chat list (for example, "put the branch on the top line and hide the project name"). Each device applies the layout once; your own later edits (in the phone app, **Settings → Chat rows**) win.

## Computer themes

Computer themes come from the computer serving your web app or the Mac app's server on that computer. The website `meshrouter.example.com` and remote connections do not apply them.

Select a published theme with **Change theme** in the command palette to track updates from that computer, or **Duplicate** it for an independent editable copy.

Manage the computer's default from the CLI:

```bash
meshrouter theme set nightfall   # Set default and switch connected/reconnecting clients once
meshrouter theme clear           # Remove the default without changing current client themes
meshrouter theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.meshrouter/userdata/themes/` on the computer (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `meshrouter theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—MeshRouter generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
