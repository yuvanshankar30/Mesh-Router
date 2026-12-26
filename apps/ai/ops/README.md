# apps/ai/ops: MeshRouter on the computers

Scripts that make each computer's T3 server reachable by the gate (`../gate`). Nothing here
deploys, creates tunnels or issues the gate's tokens. Create each tunnel (and its Workers VPC
service) in Cloudflare first and save its tunnel token in the file named below (Windows:
`E:\ai\secrets\tunnel-token`). Never pass a token on a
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
python3 apps/ai/ops/windows/send-accounts.py --here   # this Mac's own accounts, then restart it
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

## Windows PC (`windows/`)

What is installed in `E:\ai`, the scripts and the Claude sign-in: [`windows/README.md`](windows/README.md).

| Installed                                          | Undo (elevated PowerShell)                               |
| -------------------------------------------------- | -------------------------------------------------------- |
| Tasks "MeshRouter Server" and "MeshRouter Tunnel"  | `uninstall.ps1`                                          |
| `E:\ai` `app`, `claude`, `node`, `bin`, `logs`, `secrets` | `uninstall.ps1 -RemoveFiles`                      |
| `E:\ai\t3` (T3 data)                               | `uninstall.ps1 -RemoveData`                              |
| `E:\ai\projects`, `E:\ai\worktrees`                 | Never deleted by the uninstaller                         |
| `E:\ai` permissions (this user, SYSTEM, Administrators) | `icacls E:\ai /inheritance:e`                        |

`-RemoveData` keeps `E:\ai\t3\worktrees`, where T3 Code puts the worktrees it creates.

The gate's bearer token for each computer is issued with T3's CLI and stored only as a Worker
secret: see [`../gate/README.md`](../gate/README.md#secrets). Removing a task or a tunnel does not
revoke that token.

## Keys and sign-ins

- `set-voice-key.py`: saves the Groq key for voice typing (see `../gate/README.md`).
- `install-iphone.sh`: builds the iPhone app, with the watch app inside, and installs it on the
  connected iPhone. Needs an Apple ID in Xcode. With a free one, run it again every 7 days.
- `sign-in.sh`: signs a ChatGPT or Claude account in on the PC or on this Mac. You finish it in your
  browser. Run it alone to see its options. Each computer keeps its own sign-in: see
  [AI accounts](windows/README.md#ai-accounts-and-skills) for how long each one lasts and when
  MeshRouter warns.
