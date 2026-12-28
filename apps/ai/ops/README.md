# apps/ai/ops: MeshRouter on the computers

Scripts that make each computer's T3 server reachable by the gate (`../gate`). Nothing here
deploys, creates tunnels or issues the gate's tokens. Create each tunnel (and its Workers VPC
service) in Cloudflare first and save its tunnel token in the file named below (Windows:
`C:\meshrouter\secrets\tunnel-token`). Never pass a token on a
command line or commit it.

## Mac (`mac/`)

The Mac runs its own MeshRouter server (`install-runner.sh`) on port 47821, with its own threads
and settings, so it can be chosen whenever it is awake. T3 Code, its data and its port 3773 are
not touched. A second LaunchAgent runs `cloudflared` only while that server answers (checked every
5 s; two misses mean stopped).

The first time an agent needs a folder such as Desktop, macOS asks whether **MeshRouter** may open
it. Answer it at the Mac: until then other programs can wait for Desktop files too.

```sh
# From apps/ai/meshrouter, after building apps/server:
pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts DIR
apps/ai/ops/mac/install-runner.sh DIR
```

Needs `node` and `cloudflared` 2025.7.0 or newer (`brew install cloudflared`).

```sh
# Save the tunnel token first (owner-only file):
#   ~/Library/Application Support/MeshRouter/tunnel-token
apps/ai/ops/mac/install.sh            # --port, --token-file, --cloudflared, --node
apps/ai/ops/mac/status.sh
apps/ai/ops/mac/uninstall.sh          # --remove-token also deletes the token file
```

`install.sh` stores full paths to `node` and `cloudflared`; run it again if they move (for
example after an nvm upgrade), or with `--port 3773` to share T3 Code itself instead.

| Installed                                                        | Undo                                  |
| ---------------------------------------------------------------- | ------------------------------------- |
| `~/Library/LaunchAgents/com.example.meshrouter.server.plist`    | `uninstall.sh`                        |
| `MeshRouter/runner` app and program                              | `uninstall.sh` (keeps its `t3` data and `projects`) |
| `~/Library/LaunchAgents/com.example.meshrouter.tunnel.plist`    | `uninstall.sh` (unloads and deletes)  |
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

What is installed in `C:\meshrouter`, the scripts and the Claude sign-in: [`windows/README.md`](windows/README.md).

| Installed                                          | Undo (elevated PowerShell)                               |
| -------------------------------------------------- | -------------------------------------------------------- |
| Tasks "MeshRouter Server" and "MeshRouter Tunnel"  | `uninstall.ps1`                                          |
| `C:\meshrouter` `app`, `claude`, `node`, `bin`, `logs`, `secrets` | `uninstall.ps1 -RemoveFiles`                      |
| `C:\meshrouter\t3` (T3 data)                               | `uninstall.ps1 -RemoveData`                              |
| `C:\meshrouter\projects`, `C:\meshrouter\worktrees`                 | Never deleted by the uninstaller                         |
| `C:\meshrouter` permissions (this user, SYSTEM, Administrators) | `icacls C:\meshrouter /inheritance:e`                        |

`-RemoveData` keeps `C:\meshrouter\t3\worktrees`, where T3 Code puts the worktrees it creates.

The gate's bearer token for each computer is issued with T3's CLI and stored only as a Worker
secret: see [`../gate/README.md`](../gate/README.md#secrets) and
[`docs/guides/web-app.md`](../../../docs/guides/web-app.md). Removing a task or a tunnel does not
revoke that token.

## Update

MeshRouter has no published releases, so a server never updates itself and `t3 update` refuses.
Rebuild it from this repo on each computer. Running agents stop during an update.

- Mac: `git pull`, then in `apps/ai/meshrouter` run `pnpm install --frozen-lockfile` and `pnpm build`,
  then the two commands under [Mac](#mac-mac) again with a new, empty `DIR`.
- Windows PC: [`windows/README.md`](windows/README.md#update).
- Any other computer: `git pull`, the same install and build, then start the server again.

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
