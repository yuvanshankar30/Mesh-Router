# MeshRouter on the Windows PC

To install, update, undo, check, get a code for a phone, turn `lan` on or off, renew or uninstall, use `meshrouter.ps1`: see [`../README.md`](../README.md#install-and-update).

Everything lives in `C:\meshrouter`, or the folder you chose with `-Root`. Nothing is added to the system PATH and no Windows account is created.

| Path | What |
|---|---|
| `C:\meshrouter\projects`, `C:\meshrouter\worktrees` | Your work. New and cloned projects start in `projects`. The uninstaller never deletes these |
| `C:\meshrouter\data` | Server data (sessions, settings, signing keys), and projects made in the app (`projects`) |
| `C:\meshrouter\app` | The server, built from `apps/ai/meshrouter`: a folder for the version in use and one for the version before |
| `C:\meshrouter\node`, `C:\meshrouter\bin` | Its own copy of Node and cloudflared |
| `C:\meshrouter\claude` | MeshRouter's own Claude Code. It uses your existing sign-in; the other install is untouched |
| `C:\meshrouter\logs` | Logs, rotated at 10 MB |
| `C:\meshrouter\secrets` | Tunnel token file, readable by you, SYSTEM and Administrators only |

An older install keeps the folder it has; `meshrouter.ps1 status` shows it.

Scripts that `meshrouter.ps1` runs (by hand: in an administrator PowerShell with `-ExecutionPolicy Bypass -File`, and `-Root` if the folder is not `C:\meshrouter`):

- `install-service.ps1`: registers the scheduled tasks `MeshRouter Server` and, once `C:\meshrouter\secrets\tunnel-token` exists, `MeshRouter Tunnel`. Also `MeshRouter Token`, the daily gate token check. Safe to run again.
- `status.ps1`: shows the tasks, the port and the last log lines.
- `uninstall.ps1`: removes the tasks. `-RemoveProgram` also removes the app, Node, cloudflared and logs. `-RemoveFiles` also removes the app, Node, cloudflared, agent programs, accounts, logs and secrets. `-RemoveData` also removes `C:\meshrouter\data`, except `projects`, `scratch`, `workflows` and `worktrees`, where the app keeps work.

The tasks start with the PC, run hidden as the existing user with limited rights (S4U: no stored password), and restart after a crash. The server listens on `127.0.0.1:47820` only.

To let phones on your network reach it, run `meshrouter.ps1 lan on`; `lan off` stops it. That writes or removes an empty file named `lan` in `C:\meshrouter` and restarts the task `MeshRouter Server`. Windows Firewall may also have to allow `C:\meshrouter\node\node.exe` on private networks. See [phones on your network](../README.md#phones-on-your-network) first: the connection is not encrypted.

## Install

These steps are only for a PC that has no MeshRouter yet. Over an installed one they replace the app
without backing up the chats, so use [`meshrouter.ps1 install`](../README.md#install-and-update) there,
which makes the backup first and stops if it fails.

Do this once, in an administrator PowerShell. You need [Git](https://git-scm.com/downloads) and a copy
of this repo. The commands expect it in `C:\src\Mesh-Router`:

```powershell
git clone https://github.com/yuvanshankar30/Mesh-Router.git C:\src\Mesh-Router
```

1. Get Node and cloudflared. Download the Node 26.15.1 Windows x64 zip from
   [nodejs.org](https://nodejs.org/dist/v26.15.1/) and put its contents in `C:\meshrouter\node`, so that
   `C:\meshrouter\node\node.exe` exists. Download `cloudflared-windows-amd64.exe` (2025.7.0 or newer) from
   [Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
   and save it as `C:\meshrouter\bin\cloudflared.exe`. Windows needs cloudflared even without
   a website.
2. Copy the source and build it:

   ```powershell
   if (Get-ScheduledTask 'MeshRouter Server' -ErrorAction SilentlyContinue) { throw 'MeshRouter is installed here. Use meshrouter.ps1 install.' }
   robocopy "C:\src\Mesh-Router\apps\ai\meshrouter" "C:\meshrouter\app\src" /MIR /XD node_modules dist
   $env:PATH = "C:\meshrouter\node;$env:PATH"
   node C:\meshrouter\node\node_modules\npm\bin\npm-cli.js install -g pnpm@12.26.0
   cd C:\meshrouter\app\src
   pnpm install --frozen-lockfile --filter '!@meshrouter/mobile'
   pnpm build
   ```

   `robocopy` ends with a code from 1 to 7 when it worked. Plain `pnpm build` works for both local
   use and the website.
3. To use the gate, copy the tunnel token
   ([how to get it](../../../../docs/guides/web-app.md#4-connect-each-computer)) and save it from the clipboard:

   ```powershell
   New-Item -ItemType Directory -Force C:\meshrouter\secrets
   Get-Clipboard | Set-Content C:\meshrouter\secrets\tunnel-token
   ```

   The next step makes the file private.
4. Register the tasks, then check that both run and port 47820 is listed:

   ```powershell
   cd C:\src\Mesh-Router\apps\ai\ops\windows
   powershell -ExecutionPolicy Bypass -File .\install-service.ps1
   powershell -ExecutionPolicy Bypass -File .\status.ps1
   ```

## Update

MeshRouter has no published releases, so it never updates itself. Use `meshrouter.ps1 update`: see [`../README.md`](../README.md#install-and-update). Running agents stop
during an update. If the gate serves the app, deploy it from the same source too: see
[`../../gate/README.md`](../../gate/README.md#deploy).

## AI accounts and skills

Sign in to Claude and ChatGPT on this PC. Open the model picker, then **Account**, then **Add account**.
Each computer needs its own sign-in. MeshRouter warns when it knows a sign-in is about to end.

Skills go in the folders each agent reads, such as `~\.agents\skills` for Codex and OpenCode. The
[`skills`](../../../../skills/README.md) folder in this repo has some to start with.

If this account's command prompt starts another program (`AutoRun` in the registry), tools that open a plain
`cmd.exe` can hang. The installer writes `npm.cmd` and `npx.cmd` launchers in `C:\meshrouter\node` that avoid it.
