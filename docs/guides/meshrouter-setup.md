# Set up on one computer

You run MeshRouter on your own computer, with your own AI accounts. You don't need a website, a Google
sign-in or an Apple account for this, also not to [use your phone](#connect-a-phone) with it.
No screen on the computer? See [a server or virtual machine](#a-server-or-virtual-machine).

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

Your chats and settings are saved in `~/.meshrouter`. An older install keeps the folder it has. If you also use the
program MeshRouter was made from, start MeshRouter with its own folder, because it opens that program's folder if it
finds one and has none of its own yet: `MESHROUTER_HOME=~/.meshrouter pnpm start`.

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
$env:MESHROUTER_HOME = "$HOME\.meshrouter"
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

1. **Let other devices reach this computer.** This is off until you turn it on. Run these in the
   `Mesh-Router` folder.

   If the [one command](../../apps/ai/ops/README.md#install-and-update) keeps MeshRouter running in the
   background, one word also shows the code to scan, so skip step 2:
   - Anywhere, with [Tailscale](https://tailscale.com) on both devices (safest):
     `apps/ai/ops/mac/meshrouter.sh link --tailscale`
   - Same Wi-Fi: `apps/ai/ops/mac/meshrouter.sh lan on`, then `apps/ai/ops/mac/meshrouter.sh link`.
     `lan off` turns it off again.

   That is the Mac. On Linux use `apps/ai/ops/linux/meshrouter.sh`. On Windows use
   `powershell -ExecutionPolicy Bypass -File apps\ai\ops\windows\meshrouter.ps1` in an administrator
   PowerShell, with `link -Tailscale`, `lan on` and `link`.

   If you start MeshRouter yourself:
   - Same Wi-Fi: stop it, then `node apps/ai/meshrouter/apps/server/dist/bin.mjs serve --lan`.
   - Tailscale: leave it running and run `node apps/ai/meshrouter/apps/server/dist/bin.mjs pair --tailscale`.
     It prints its own QR code to scan, so skip step 2. If you use your own folder (`MESHROUTER_HOME`), add
     `--base-dir` and that folder.
2. In the web app on the computer, open the account menu at the bottom left and choose **Connect a phone**.
3. On your phone, open MeshRouter, choose **Add a computer** and scan the code. The code and **Copy link**
   work once, for 5 minutes. Anyone who has the link can use your computer, so don't share it.

To end a phone's access, open **Connect a phone** again and click **Remove** next to it under
**Connected devices**.

> **Important:** The same Wi-Fi way is not encrypted. Others on that network could read your chats and
> take over the connection. Use it only on a network you trust. Tailscale is the safer choice.

If the computer's address on your Wi-Fi changes, open **Settings > Computers** on the phone, open
the computer and change its URL. You don't need to pair again.

## A server or virtual machine

A Linux computer with no screen can run the agents. Your phone, a browser or another computer then connects
straight to it. No desktop app, website or sign-in of ours is needed. This has not been run on a real
computer yet.

1. **Rent or make one.** A Linux with systemd (for example Ubuntu 24.04), 8 GB of free disk space, and 4 GB
   of memory and swap together to build the app.
2. **As root (or with `sudo`), install the tools**: Git and `curl` from your system's installer,
   [Node](https://nodejs.org/en/download) 26.15.1 for every user, then `npm install -g pnpm@12.26.0`. Install
   [Tailscale](https://tailscale.com/download) on the machine and on your phone, and sign in to both. In its
   admin console, on the DNS page, turn on HTTPS certificates.
3. **Still as root, make an ordinary user.** Agents run as that user, so it must not be root. The last lines
   let you sign in with the same SSH key as root. Without Tailscale, leave its line out.

   ```bash
   adduser meshrouter
   loginctl enable-linger meshrouter
   tailscale set --operator=meshrouter
   install -d -m 700 -o meshrouter -g meshrouter ~meshrouter/.ssh
   install -m 600 -o meshrouter -g meshrouter ~/.ssh/authorized_keys ~meshrouter/.ssh/authorized_keys
   ```

   With `sudo` from another user, put `sudo` in front of each line. The machine has no `authorized_keys`
   file if you sign in with a password: then leave the last two lines out.
4. **Sign in as that user**, with `ssh meshrouter@ADDRESS`, not `su`. The rest needs no root. Install the
   agents you want there, such as Claude Code or Codex. If you add one later, run the install line's last part
   again, without `--tailscale`, so that the server finds it.
5. **Run one line.** It builds MeshRouter, keeps it running and ends with a QR code, a link and a code:

   ```bash
   git clone https://github.com/yuvanshankar30/Mesh-Router.git ~/Mesh-Router && ~/Mesh-Router/apps/ai/ops/linux/meshrouter.sh install --tailscale
   ```

6. **Connect.** On the phone, choose **Add a computer** and scan the code. In a browser on another device,
   open the link. For a new code: `~/Mesh-Router/apps/ai/ops/linux/meshrouter.sh link --tailscale`.
7. **Sign in to the agents** there, in the terminal, with each agent's own sign-in command, or in the app
   once you are connected.

**Without Tailscale**, leave `--tailscale` out of step 5. The install then lists the other ways:

- An address of your own with HTTPS, such as a proxy that passes requests (WebSockets included) to
  `127.0.0.1:47821`: `meshrouter.sh link --address https://vm.example.com`.
- A device on the same private network: `meshrouter.sh lan on`, then `meshrouter.sh link`. This is not
  encrypted.

**What is open to whom.** After a plain install, only the machine itself can reach the server. With
`--tailscale`, the devices in your tailnet. With `lan on`, devices on the same private network; public
internet addresses are refused. With your own address, whoever can reach that address. In every case a
device needs a code from the machine, or an earlier pairing, to get in.

`meshrouter.sh update`, `undo`, `status` and `uninstall` work as
[on a Mac](../../apps/ai/ops/README.md#install-and-update).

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
`pnpm start`. Don't use `npx`: MeshRouter publishes no packages, so it would install someone else's program.
MeshRouter's own `update` and `service install` commands refuse to run for the same reason.

To keep a copy of your chats first, see [Back up and restore](../../apps/ai/meshrouter/docs/user/backup-and-restore.md).
If you used the install command for [Mac, Linux or Windows](../../apps/ai/ops/README.md#install-and-update),
use its `update` instead: it makes that copy for you and can go back.

## What next

| I want to | Read |
|---|---|
| Use the Mac app | [Build it](../../apps/ai/meshrouter/apps/mac/README.md#build). It opens this Mac's own server by itself |
| Reach my computers from any browser | [Set up your own website](web-app.md) |
| Use the iPhone app | [Install it](install-iphone.md), then [connect it](#connect-a-phone). No website needed |
| Use the Apple Watch app | [Install the apps](install-iphone.md), then [add a computer](#connect-a-phone) on the iPhone. No website needed |
| Keep the server running in the background | [One command for Mac, Linux or Windows](../../apps/ai/ops/README.md#install-and-update) |
| Run it on a server or virtual machine | [A server or virtual machine](#a-server-or-virtual-machine) |
| Change the code | [CONTRIBUTING.md](../../CONTRIBUTING.md) |

All guides are in the [index](../README.md). If a step here fails, [open an issue](https://github.com/yuvanshankar30/Mesh-Router/issues).
Leave out the pairing link, your account name and your chats.
