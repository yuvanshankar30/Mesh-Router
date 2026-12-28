# apps/ai/ops: MeshRouter on the computers

Scripts that make each computer's T3 server reachable by the gate (`../gate`). Nothing here
deploys or creates tunnels. Never pass a token on a command line or commit it.

## Install and update

One command per computer. It checks what is missing first, and changes nothing until all of it is there.

Mac, in Terminal:

```sh
git clone https://github.com/yuvanshankar30/Mesh-Router.git ~/Mesh-Router && ~/Mesh-Router/apps/ai/ops/mac/meshrouter.sh install
```

Windows, in PowerShell opened with "Run as administrator":

```powershell
git clone https://github.com/yuvanshankar30/Mesh-Router.git "$HOME\Mesh-Router"; powershell -ExecutionPolicy Bypass -File "$HOME\Mesh-Router\apps\ai\ops\windows\meshrouter.ps1" install
```

Keep that folder: the other commands are the same line with another word in place of `install`, without the `git clone`.

| Word | What it does |
|---|---|
| `install` | Builds, installs and starts MeshRouter. Safe to run again |
| `update` | Gets the newest version of `main` and installs it. The copy must be on `main`, with no changes of its own |
| `undo` | Goes back to the version before. Run it again to go forward |
| `status` | Shows the version, the server, the tunnel and how long the gate token works |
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
  On a Mac this includes a service set up by an earlier copy of these scripts, which has no marker.
- `install`, `update` and `undo` restart the server, so agents that are working then stop.
- An older version can't open chats that a newer one has upgraded. Then `undo` puts the newer version
  back and says so.
- On a Mac, use Node from nodejs.org. Homebrew's Node can't be copied into the app; the installer checks.
- The Windows command has not been run on a real PC yet.

### The two tokens

**Tunnel token.** Connects the computer to Cloudflare, and does not run out. Once per computer, make a
tunnel in the [Workers VPC dashboard](https://dash.cloudflare.com/?to=/:account/workers/vpc/tunnels) and a
VPC service for its port (47821 on a Mac, 47820 on Windows). `install` asks for the token and saves it
in a file only you can read. Without one, only the computer itself can reach its server.

**Gate token.** Lets the gate use the computer's server, and works for 90 days. When it runs out, the
site can't reach the computer until you run `renew`; its chats are safe. In the last 7 days `status`
warns, and a message opens on the computer's own screen every day at 10:00.

`renew` makes a new one and saves it as a secret of the gate's Worker without showing it. Run it after the
first install too. It needs two things on that computer: your Worker's own values in
`apps/ai/gate/wrangler.jsonc` (it stops on the example ones), and a Cloudflare sign-in (run
`npx wrangler login` in `apps/ai/gate` once). The computer's name at the gate is `mac` or `pc`; for
another, use `renew NAME` (Windows: `renew -Computer NAME`).

The old token is ended only after the gate has connected with the new one, so open the computer on the
site while `renew` waits. If you do it later, the next `status` or daily check ends the old one. Only
older tokens made for the same computer name and gate are ended. If `renew` can't tell whether the gate
took the new token, it ends none.
Known limit: two Cloudflare accounts with a Worker of the same name are not told apart.

`./checks.sh install` tests the Mac script with stand-in tools.

## Mac (`mac/`)

The Mac runs its own MeshRouter server (`install-runner.sh`) on port 47821, with its own threads
and settings, so it can be chosen whenever it is awake. T3 Code, its data and its port 3773 are
not touched. A second LaunchAgent runs `cloudflared` only while that server answers (checked every
5 s; two misses mean stopped).

The first time an agent needs a folder such as Desktop, macOS asks whether **MeshRouter** may open
it. Answer it at the Mac: until then other programs can wait for Desktop files too.

`meshrouter.sh` runs the scripts below. You can also run them yourself:

```sh
# From apps/ai/meshrouter, after building apps/server:
pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts DIR
apps/ai/ops/mac/install-runner.sh DIR
```

```sh
# The tunnel. Its token is in ~/Library/Application Support/MeshRouter/tunnel-token
apps/ai/ops/mac/install.sh            # --port, --token-file, --cloudflared, --node
apps/ai/ops/mac/status.sh
apps/ai/ops/mac/uninstall.sh          # --remove-token also deletes the token file
```

`install.sh` stores full paths to `node` and `cloudflared`; run it again if they move, or with
`--port 3773` to share T3 Code itself instead.

| Installed                                                        | Undo                                  |
| ---------------------------------------------------------------- | ------------------------------------- |
| `~/Library/LaunchAgents/com.example.meshrouter.server.plist`    | `uninstall.sh`                        |
| `MeshRouter/runner` app and program                              | `uninstall.sh` (keeps its `t3` data and `projects`) |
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
  --base-dir "$HOME/Library/Application Support/MeshRouter/runner/t3"
```

To end one session, replace `list` with `revoke <session-id>`.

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
| `C:\meshrouter\t3` (T3 data)                               | `uninstall.ps1 -RemoveData`                              |
| `C:\meshrouter\projects`, `C:\meshrouter\worktrees`                 | Never deleted by the uninstaller                         |
| `C:\meshrouter` permissions (this user, SYSTEM, Administrators) | `icacls C:\meshrouter /inheritance:e`                        |

`-RemoveData` keeps `C:\meshrouter\t3\worktrees`, where T3 Code puts the worktrees it creates.

<<<<<<< 4af0ab59
The gate's bearer token for each computer is issued with T3's CLI and stored only as a Worker
secret: see [`../gate/README.md`](../gate/README.md#secrets) and
[`docs/guides/web-app.md`](../../../docs/guides/web-app.md). Removing a task or a tunnel does not
=======
The gate's bearer token for each computer is issued with T3's CLI (`renew` does it) and stored only as a
Worker secret: see [`../gate/README.md`](../gate/README.md#secrets). Removing a task or a tunnel does not
>>>>>>> w/p-56
revoke that token.

## Update

MeshRouter has no published releases, so a server never updates itself and `t3 update` refuses.

- Mac and Windows PC: the `update` command under [Install and update](#install-and-update).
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
