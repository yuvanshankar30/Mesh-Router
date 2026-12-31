# Run MeshRouter in the background

Scripts that keep a MeshRouter server running on a computer and make it reachable by [the gate](../gate/README.md).
Nothing here deploys or creates tunnels: the [website guide](../../../docs/guides/web-app.md#4-connect-each-computer) does.
Without a website you need only the server, not the tunnel. Never pass a token on a command line or commit it.
For a computer with no screen, start with [a server or virtual machine](../../../docs/guides/meshrouter-setup.md#a-server-or-virtual-machine).

## Install and update

One command per computer. It checks what is missing first, and changes nothing until all of it is there.

Mac, in Terminal:

```sh
git clone https://github.com/yuvanshankar30/Mesh-Router.git ~/Mesh-Router && ~/Mesh-Router/apps/ai/ops/mac/meshrouter.sh install
```

Linux (a computer, server or virtual machine with systemd), in a terminal, as an ordinary user and not root:

```sh
git clone https://github.com/yuvanshankar30/Mesh-Router.git ~/Mesh-Router && ~/Mesh-Router/apps/ai/ops/linux/meshrouter.sh install
```

Windows, in PowerShell opened with "Run as administrator":

```powershell
git clone https://github.com/yuvanshankar30/Mesh-Router.git "$HOME\Mesh-Router"; powershell -ExecutionPolicy Bypass -File "$HOME\Mesh-Router\apps\ai\ops\windows\meshrouter.ps1" install
```

For your own website, first run only the `git clone` part, copy your `apps/ai/settings.json` into that folder, then
run `install` (on a Mac or Linux, `install --website`). The server is built with your site's address, and adding the file
later does not rebuild it.

Keep that folder: the other commands are the same line with another word in place of `install`, without the `git clone`.

| Word | What it does |
|---|---|
| `install` | Builds, installs and starts MeshRouter. Safe to run again. On a Mac or Linux, `--website` also asks for the tunnel token. To end with a code for a phone, add `--lan`, `--tailscale` or `--address https://…` (Windows: `-Lan`, `-Tailscale`, `-Address`) |
| `update` | Gets the newest version of `main` and installs it. The copy must be on `main`, with no changes of its own |
| `undo` | Goes back to the version before. Run it again to go forward |
| `status` | Shows the version, the server and the tunnel, and how long the gate token works if there is one |
| `link` | Shows a QR code, link and code for a phone or another computer. See [below](#a-code-for-a-phone-or-another-computer) |
| `lan on`, `lan off` | Lets phones on your network reach this computer, or stops that. See [below](#phones-on-your-network) |
| `renew` | Gives the gate a new token for this computer |
| `uninstall` | Removes the program. Installing again picks up the same chats |

- None of these deletes a chat or a project.
- Before the version changes, the chats are [backed up](../meshrouter/docs/user/backup-and-restore.md),
  into `backups` in the server's data folder. If that fails, nothing is changed.
- If a new version does not start, the one before is put back. If a command stops halfway, run it
  again: it first finishes going back, and says so. If the version before can't start either, it
  prints how to restore the backup from before the change.
- A MeshRouter service that these scripts did not set up is left alone: the command stops and names it.
  To stop it and use this install instead, add `--replace` (Windows: `-Replace`).
  On a Mac and Linux this includes a service set up by hand or by an earlier copy of these scripts, which
  has no marker.
- `install`, `update`, `undo` and `lan` restart the server, so agents that are working then stop.
- An older version can't open chats that a newer one has upgraded. Then `undo` puts the newer version
  back and says so.
- On a Mac, use Node from nodejs.org. Homebrew's Node can't be copied into the app; the installer checks.
- The Linux and Windows commands have not been run on a real computer yet.

### A code for a phone or another computer

No website is needed. At first only the computer itself can reach its server, and a plain `install` leaves
it that way. `link` shows a QR code, link and code, which work once, for 5 minutes. Pick how the phone gets
to the computer:

| Way | Command (Mac or Linux; Windows below) | Who can reach the server |
|---|---|---|
| [Tailscale](https://tailscale.com) on both devices. Safest, works anywhere | `meshrouter.sh link --tailscale` | Devices in your tailnet, encrypted |
| The same network | `meshrouter.sh lan on`, then `meshrouter.sh link` | Anyone on that network, not encrypted |
| An address of your own, such as a proxy with HTTPS | `meshrouter.sh link --address https://…` | Whoever can reach that address |

On Windows: `meshrouter.ps1 link -Tailscale`, `lan on` then `link`, or `link -Address https://…`.
The address of your own has to pass requests, WebSockets included, to `127.0.0.1` on the server's port
(47821 on a Mac and Linux, 47820 on Windows).

Tailscale and your own address keep passing requests on, also after `lan off`, `update` and `uninstall`. To
stop Tailscale: `tailscale serve --https=443 --set-path=/ off`. The scripts say so when it still does.

### Phones on your network

To let phones on the same network in:

```sh
~/Mesh-Router/apps/ai/ops/mac/meshrouter.sh lan on     # lan off takes it back
~/Mesh-Router/apps/ai/ops/linux/meshrouter.sh lan on
```

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\Mesh-Router\apps\ai\ops\windows\meshrouter.ps1" lan on
```

`lan` restarts the server. The choice is kept after an update, and `uninstall` forgets it. On Windows, the
firewall may also have to allow `C:\meshrouter\node\node.exe` on private networks. A Linux firewall has to
allow port 47821. Connections from public internet addresses are still refused.

The connection is plain HTTP, so others on that network can read what is sent, the sign-in included.
Turn it on only on a network you trust. Tailscale is the safer way:
[remote access](../meshrouter/docs/user/remote-access.md). Removing a phone on your website does not end
its own pairing with the computer: remove it on the computer.

### The two tokens

Only a website needs them.

**Tunnel token.** Connects the computer to Cloudflare, and does not run out. Once per computer, make a
tunnel in the [Workers VPC dashboard](https://dash.cloudflare.com/?to=/:account/workers/vpc/tunnels) and a
VPC service for its port (47821 on a Mac and Linux, 47820 on Windows). `install --website` on a Mac or
Linux, or `install` on Windows, asks for the token and saves it in a file only you can read. A saved token keeps working
with a plain `install` or `update`.

**Gate token.** Lets the gate use the computer's server, and works for 90 days. When it runs out, the
site can't reach the computer until you run `renew`; its chats are safe. In the last 7 days `status`
warns, and on a Mac or Windows a message opens on the computer's own screen every day at 10:00. Linux
shows no message: run `status` to see how long the token works.

`renew` makes a new one and saves it as a secret of the gate's Worker without showing it. Run it after the
first install too. It needs two things on that computer: your site's settings
(copy your `apps/ai/settings.json` there and run `pnpm settings` in `apps/ai/gate`), and a Cloudflare sign-in (run
`npx wrangler login` in `apps/ai/gate` once). The computer's name at the gate is `mac`, `linux` or `pc`; for
another, use `renew NAME` (Windows: `renew -Computer NAME`).

The old token is ended only after the gate has connected with the new one, so open the computer on the
site while `renew` waits. If you do it later, the next `status` or daily check ends the old one. Only
older tokens made for the same computer name and gate are ended. If `renew` can't tell whether the gate
took the new token, it ends none.
Known limit: two Cloudflare accounts with a Worker of the same name are not told apart.

`./checks.sh install` tests the Mac and Linux scripts with stand-in tools. `test/windows-install.test.ps1`
tests parts of the Windows script.

## Mac (`mac/`)

The Mac runs its own MeshRouter server (`install-runner.sh`) on port 47821, with its own threads
and settings, so it can be chosen whenever it is awake. MeshRouter, its data and its port 3773 are
not touched. A second LaunchAgent runs `cloudflared` only while that server answers (checked every
5 s; two misses mean stopped).

The first time an agent needs a folder such as Desktop, macOS asks whether **MeshRouter** may open
it. Answer it at the Mac: until then other programs can wait for Desktop files too.

`meshrouter.sh` runs the scripts below. You can also run them yourself.

**1. The server.** Needs Node. After `pnpm install` and `pnpm build`, in `apps/ai/meshrouter`, with a new, empty
folder of your choice instead of `/path/to/new-folder`:

```sh
pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts /path/to/new-folder
node scripts/trim-server-install.ts /path/to/new-folder
../ops/mac/install-runner.sh /path/to/new-folder
```

You should see `Runner answers on port 47821`.

**2. The tunnel**, only for a website. Needs `cloudflared` 2025.7.0 or newer (`brew install cloudflared`). Copy
the tunnel token, then save it from the clipboard in a file that only you can read:

```sh
mkdir -p "$HOME/Library/Application Support/MeshRouter"
(umask 077; pbpaste > "$HOME/Library/Application Support/MeshRouter/tunnel-token")
```

Then, from the root of the repo:

```sh
apps/ai/ops/mac/install.sh            # --port, --token-file, --cloudflared, --node
apps/ai/ops/mac/status.sh
apps/ai/ops/mac/uninstall.sh          # --remove-token also deletes the token file
```

`install.sh` stores full paths to `node` and `cloudflared`; run it again if they move, or with
`--port 3773` to share MeshRouter itself instead.

| Installed                                                        | Undo                                  |
| ---------------------------------------------------------------- | ------------------------------------- |
| `~/Library/LaunchAgents/com.example.meshrouter.server.plist`    | `uninstall.sh`                        |
| `MeshRouter/runner` app and program                              | `uninstall.sh` (keeps its `data` and `projects`) |
| `~/Library/LaunchAgents/com.example.meshrouter.tunnel.plist`    | `uninstall.sh` (unloads and deletes)  |
| `~/Library/LaunchAgents/com.example.meshrouter.token.plist`     | `uninstall.sh` (daily gate token check) |
| `~/Library/Application Support/MeshRouter/` script, config, logs | `uninstall.sh`                        |
| `tunnel-token` in that folder (you put it there)                 | `uninstall.sh --remove-token`         |

The log `tunnel.log` rotates at 1 MB (one old copy). Token-like strings are redacted.

To see or end a session on this Mac's own server (without the website):

```sh
"$HOME/Library/Application Support/MeshRouter/runner/MeshRouter" \
  "$HOME/Library/Application Support/MeshRouter/runner/app/dist/bin.mjs" \
  auth session list \
  --base-dir "$HOME/Library/Application Support/MeshRouter/runner/data"
```

An older install keeps the folder it has; `meshrouter.sh status` shows it.

To end one session, replace `list` with `revoke <session-id>`.

## Linux (`linux/`)

The server runs as a systemd user service of the person who installed it, on port 47821, with its chats in
`~/.local/share/meshrouter/runner/data` (under `$XDG_DATA_HOME` if you set it). An older install keeps the folder it has; `meshrouter.sh status` shows it. Agents run as that same
user, so root is refused. `install` turns on lingering (`loginctl enable-linger`), so that the server keeps
running after you sign out; if that is refused, it prints the `sudo` command. A computer without systemd
can only [run it by hand](../../../docs/guides/meshrouter-setup.md#run-it).

It needs Git, `curl`, Node 26 or newer, pnpm and 8 GB of free disk space. A website also needs `cloudflared`
2025.7.0 or newer.

| Installed                                                       | Undo                                             |
| --------------------------------------------------------------- | ------------------------------------------------ |
| `~/.config/systemd/user/meshrouter-server.service`              | `meshrouter.sh uninstall`                        |
| `~/.config/systemd/user/meshrouter-tunnel.service` (website)    | `meshrouter.sh uninstall`                        |
| `~/.local/share/meshrouter/runner` app and program              | `meshrouter.sh uninstall` (keeps `data` and `projects`) |
| `~/.local/share/meshrouter` watcher script, config, logs        | `meshrouter.sh uninstall`                        |
| `tunnel-token` in that folder (you put it there)                | `meshrouter.sh uninstall --remove-token`         |
| Lingering for your user                                         | `loginctl disable-linger`, if nothing else needs it |

Errors are in `runner/server.log`. The server's other output is not kept: it prints a live pairing code.

## Windows PC (`windows/`)

`meshrouter.ps1` installs in `C:\meshrouter`, or in the folder MeshRouter already uses. `-Root` picks
another one, new or empty; give it again when you install again after `uninstall`.
The rest of this page says `C:\meshrouter` for that folder.

What is installed there, the scripts and the Claude sign-in: [`windows/README.md`](windows/README.md).

| Installed                                          | Undo (elevated PowerShell)                               |
| -------------------------------------------------- | -------------------------------------------------------- |
| Tasks "MeshRouter Server", "MeshRouter Tunnel" and "MeshRouter Token" | `uninstall.ps1`                                          |
| `C:\meshrouter` `app`, `node`, `bin`, `logs`               | `meshrouter.ps1 uninstall`                               |
| Those and `C:\meshrouter` `accounts`, `claude`, `tools`, `secrets` | `uninstall.ps1 -RemoveFiles`                    |
| `C:\meshrouter\data` (its data)                            | `uninstall.ps1 -RemoveData`                              |
| `C:\meshrouter\projects`, `C:\meshrouter\worktrees`                 | Never deleted by the uninstaller                         |
| `C:\meshrouter` permissions (this user, SYSTEM, Administrators) | `icacls C:\meshrouter /inheritance:e`                        |

`-RemoveData` keeps `C:\meshrouter\data\worktrees`, where MeshRouter puts the worktrees it creates.
An older install keeps the folder it has; `meshrouter.ps1 status` shows it.

The gate's bearer token for each computer is made on that computer (`renew` does it) and stored only as a
Worker secret: see [the website guide](../../../docs/guides/web-app.md#5-build-deploy-and-sign-in). Removing a task or a tunnel does not
revoke that token.

## Update

MeshRouter has no published releases, so a server never updates itself and `meshrouter update` refuses.

- Mac, Linux and Windows PC: the `update` command under [Install and update](#install-and-update).
- Any other computer: `git pull`, then in `apps/ai/meshrouter` run `pnpm install --frozen-lockfile`
  and `pnpm build`, and start the server again.

If the gate serves the app, deploy it from the same source: see [`../gate/README.md`](../gate/README.md#deploy).

## Keys and sign-ins

Hosting and Apple build values come from the checked `apps/ai/settings.json` file. See the
[gate guide](../gate/README.md#hosting-settings). Server listener ports and tunnel tokens
are set on each computer when installing its private service.

Sign in to Claude and ChatGPT separately on each computer. MeshRouter shows expiry warnings for
sign-ins it can check with [usage access](../meshrouter/docs/user/usage.md) allowed.

- `check-gate.sh <site-url>`: checks that your website supports code sign-in (`403 refused` from
  `/gate/app/connect`) before installing new app builds. Stops with `Update your website first.` if
  not.
- `set-voice-key.py`: saves the Groq key for voice typing (see `../gate/README.md`).
- `install-iphone.sh [check|rehearse]`: builds the iPhone app, with its keyboard and the Watch app
  inside, and installs it on your connected iPhone. A free Apple ID in Xcode is enough; then run it
  again every 7 days. See [the install guide](../../../docs/guides/install-iphone.md). Its tests:
  `python3 apps/ai/ops/install-iphone.test.py`.
- `testflight.sh check|archive|upload`: puts the same apps on TestFlight. Needs a paid membership.
  `archive` runs `check-gate.sh` before building. See [the release guide](../../../docs/guides/apple-release.md).

## Site monitor

The gate checks its computers, but a separate computer must check the website in case
the gate itself stops. Configure [offline alerts](../gate/README.md#offline-alerts) first.
On one normally awake computer, save the same webhook address in an owner-only file
outside the repository. The check reads the selected hosting settings, fetches the public
sign-in page, and saves its last state in a local file. It sends once after two misses and
once when the page recovers. After a failed site probe it checks independent HTTPS connectivity.
If the checker appears offline, the miss does not count. A failed notification backs off and is
retried on a later run. Without monitoring settings or the webhook, the check exits before doing
network or state-file work.

Run once from within the repo using your own absolute paths (the arguments are file
paths, never the webhook address):

```sh
node apps/ai/ops/check-site.mjs /path/to/private/site-state.json /path/to/private/webhook.txt
```

Set `MESHROUTER_SETTINGS` to an absolute settings path if checking the test site or using
a different location. Use separate state files and receiver secrets for live and test. State
written by this version is tied to its configured site. The optional last
argument can be omitted if the configured webhook secret is already in the process
environment.

Schedule that exact command every five minutes on one computer. For macOS/Linux use
`crontab -e` and add a line like the following (use full paths to Node and the checkout,
and quote paths containing spaces). Protect the webhook file with mode 600.

```cron
*/5 * * * * /path/to/node /path/to/repo/apps/ai/ops/check-site.mjs /path/to/private/site-state.json /path/to/private/webhook.txt
```

For Windows use Task Scheduler, an ordinary user task repeating every five minutes
indefinitely, with the full path to `node.exe` as Program and the quoted script, state
file and secret file paths as Arguments. Grant only the task's user access to the
secret file. Choose “Do not start a new instance” if the task is already running.
No server restart or public listener is required.

Use the computer's normal network connection and keep it awake. If the checking
computer itself loses power or internet it cannot send a site alert. The gate's computer
alerts still work if the gate and its receiver are available.
