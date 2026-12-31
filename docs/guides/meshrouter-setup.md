# Set up on one computer

You run MeshRouter on your own computer, with your own AI accounts. You don't need a website, a Google
sign-in or an Apple account for this, also not to [use your phone](#connect-a-phone) with it.

## What you need

- macOS, Windows or Linux, and [Git](https://git-scm.com/downloads). On Linux, `curl` too: MeshRouter uses it to
  install an agent
- [Node](https://nodejs.org/en/download) 26.15.1. Check it with `node -v`: the Node in a Linux system's own
  packages is often older. The steps below install pnpm 12.26.0
- An account for at least one agent: Claude Code, Codex, Antigravity or OpenCode. MeshRouter can install
  the first three for you. Install and sign in to OpenCode yourself

## Run it

Run these in a terminal, one at a time. On Windows, use PowerShell and read [On Windows](#on-windows) first.

```bash
git clone https://github.com/yuvanshankar30/Mesh-Router.git
```

```bash
cd Mesh-Router/apps/ai/meshrouter
```

```bash
npm install -g pnpm@12.26.0
```

```bash
pnpm install
```

```bash
pnpm build
```

```bash
pnpm start
```

If `npm install -g` stops with `EACCES` on Linux or a Mac, your Node belongs to the whole system. Run it
again with `sudo` in front.

`pnpm start` opens the app in your browser and prints a `pairingUrl:` link in the terminal. The browser
page asks for a pairing token: open the printed link instead, and it lets that browser in. The link works
once, so don't share it. Keep the terminal open while you use the app, and press Ctrl+C there to stop it.
Then:

1. Set up your agents on the first page (press **Set up** next to your agent and sign in with your own
   account), or press **Set up a provider** in the message box. Check that yours shows as signed in.
2. Select **Open folder** and pick a folder with your code.
3. Press **New**, choose a model, and send a message.

### Add another account

You can use two or more accounts of the same agent, such as a personal and a work Claude account.

1. In a chat, open the model picker and select the agent. Choose **Account**, then **Add account** (or
   press **+**).
2. Choose the agent again, give the account a name, and press **Add provider**.
3. Press **Sign in** and finish there. **Skip for now** adds it without a sign-in; later, pick the account,
   then choose **Account** and **Manage account**.

Claude, Codex, OpenCode, Pi, Antigravity and Grok give each new account its own sign-in. GitHub
Copilot, fx and Kiro keep one sign-in per computer, so a second account needs its own token or API key,
and Muse Code has one account per computer. Each agent's page in
[the user docs](../../apps/ai/meshrouter/docs/user) says what else is shared. **Manage account** is also where
you switch or sign out of an account.

Your chats and settings are saved in `~/.t3`. If you also use the original `t3` app, start MeshRouter with its own
folder so that the two don't mix: `T3CODE_HOME=~/.meshrouter pnpm start`.

MeshRouter sends no usage data to anyone. See [what it collects and contacts](../../apps/ai/meshrouter/docs/user/telemetry.md).

To see or end a browser's session on this server, run these from `apps/ai/meshrouter` (add
`--base-dir ~/.meshrouter` if you use that folder):

```bash
node apps/server/dist/bin.mjs auth session list
node apps/server/dist/bin.mjs auth session revoke <session-id>
```

### On Windows

PowerShell can't put a setting in front of a command. Set it first, on its own line. To start
MeshRouter with its own folder:

```powershell
$env:T3CODE_HOME = "$HOME\.meshrouter"
pnpm start
```

A setting lasts until you close that PowerShell window.

If `npm` or `pnpm` stops with "running scripts is disabled on this system", allow scripts for your own
Windows account, then try again:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## Connect a phone

No website is needed: the phone talks straight to your computer. The computer must be awake, MeshRouter
must be running, and the phone must be able to reach it.

1. **Let other devices reach this computer.** This is off until you turn it on. Pick one, and run it in the
   `Mesh-Router` folder:
   - Same Wi-Fi, with MeshRouter kept running in the background on a Mac by the
     [one command](../../apps/ai/ops/README.md#install-and-update): `apps/ai/ops/mac/meshrouter.sh lan on`.
     `lan off` turns it off again.
   - Same Wi-Fi, with MeshRouter kept running in the background on Windows: make an empty file named `lan`
     in `C:\meshrouter`, then restart the task `MeshRouter Server`. Delete the file and restart the task to
     turn it off again.
   - Same Wi-Fi, when you start MeshRouter yourself: stop it, then
     `node apps/ai/meshrouter/apps/server/dist/bin.mjs serve --lan`.
   - Anywhere, with [Tailscale](https://tailscale.com) on both devices: leave MeshRouter running and run
     `node apps/ai/meshrouter/apps/server/dist/bin.mjs pair --tailscale`. It prints its own QR code to
     scan, so skip step 2.

   `pair` has to know where a background server keeps its data. On a Mac, add
   `--base-dir "$HOME/Library/Application Support/MeshRouter/runner/t3"`; on Windows,
   `--base-dir C:\meshrouter\t3`. If you use your own folder (`T3CODE_HOME`), add `--base-dir` and that
   folder to these commands.
2. In the web app on the computer, open the account menu at the bottom left and choose **Connect a phone**.
3. On your phone, open MeshRouter, choose **Add a computer** and scan the code. The code and **Copy link**
   work once, for 5 minutes. Anyone who has the link can use your computer, so don't share it.

To end a phone's access, open **Connect a phone** again and click **Remove** next to it under
**Connected devices**.

> **Important:** The same Wi-Fi way is not encrypted. Others on that network could read your chats and
> take over the connection. Use it only on a network you trust. Tailscale is the safer choice.

If the computer's address on your Wi-Fi changes, open **Settings > Environments** on the phone, open
the computer and change its URL. You don't need to pair again.

## Use another computer from this one

1. On the other computer, let other devices reach it (step 1 above), open **Connect a phone** and click
   **Copy link**.
2. On this computer, open the account menu, choose **Computers**, paste the link and click
   **Add a computer**.

The computer is saved in this browser. **Remove** forgets it here. To end this browser's access too, remove
it under **Connected devices** on the other computer.

If the other computer's address changes, choose **Remove** and add it again with a new link. **Remove**
deletes the chats and unsent messages saved in this browser, but nothing on that computer.

## Update it

Stop MeshRouter, then in `apps/ai/meshrouter` run `git pull`, `pnpm install`, `pnpm build` and
`pnpm start`. Don't use `npx t3`: it installs the original project, not MeshRouter.
MeshRouter's own `update` and `service install` commands refuse to run for the same reason.

To keep a copy of your chats first, see [Back up and restore](../../apps/ai/meshrouter/docs/user/backup-and-restore.md).
If you used the install command for [Mac or Windows](../../apps/ai/ops/README.md#install-and-update), use its
`update` instead: it makes that copy for you and can go back.

## What next

| I want to | Read |
|---|---|
| Use the Mac app | [Build it](../../apps/ai/meshrouter/apps/mac/README.md#build). It opens this Mac's own server by itself |
| Reach my computers from any browser | [Set up your own website](web-app.md) |
| Use the iPhone app | [Install it](install-iphone.md), then [connect it](#connect-a-phone). No website needed |
| Use the Apple Watch app | [Set up your own website](web-app.md) first, then [install the apps](install-iphone.md) |
| Keep the server running in the background | [One command for Mac or Windows](../../apps/ai/ops/README.md#install-and-update) |
| Change the code | [CONTRIBUTING.md](../../CONTRIBUTING.md) |

All guides are in the [index](../README.md). If a step here fails, [open an issue](https://github.com/yuvanshankar30/Mesh-Router/issues).
Leave out the pairing link, your account name and your chats.
