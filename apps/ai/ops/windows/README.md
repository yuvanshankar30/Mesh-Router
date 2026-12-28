# MeshRouter on the Windows PC

To install, update, undo, check, renew or uninstall, use `meshrouter.ps1`: see [`../README.md`](../README.md#install-and-update).

Everything lives in `C:\meshrouter`, or the folder you chose with `-Root`. Nothing is added to the system PATH and no Windows account is created.

| Path | What |
|---|---|
| `C:\meshrouter\projects`, `C:\meshrouter\worktrees` | Your work. New and cloned projects start in `projects`. The uninstaller never deletes these |
| `C:\meshrouter\t3` | T3 server data (sessions, settings, signing keys), and projects made in the app (`projects`) |
| `C:\meshrouter\app` | The server, built from `apps/ai/meshrouter`: a folder for the version in use and one for the version before |
| `C:\meshrouter\node`, `C:\meshrouter\bin` | Its own copy of Node and cloudflared |
| `C:\meshrouter\claude` | MeshRouter's own Claude Code. It uses your existing sign-in; the other install is untouched |
| `C:\meshrouter\logs` | Logs, rotated at 10 MB |
| `C:\meshrouter\secrets` | Tunnel token file, readable by you, SYSTEM and Administrators only |

Scripts that `meshrouter.ps1` runs (by hand: in an administrator PowerShell with `-ExecutionPolicy Bypass -File`, and `-Root` if the folder is not `C:\meshrouter`):

- `install-service.ps1`: registers the scheduled tasks `MeshRouter Server` and, once `C:\meshrouter\secrets\tunnel-token` exists, `MeshRouter Tunnel`. Also `MeshRouter Token`, the daily gate token check. Safe to run again.
- `status.ps1`: shows the tasks, the port and the last log lines.
- `uninstall.ps1`: removes the tasks. `-RemoveProgram` also removes the app, Node, cloudflared and logs. `-RemoveFiles` also removes the app, Node, cloudflared, agent programs, accounts, logs and secrets. `-RemoveData` also removes `C:\meshrouter\t3`, except `projects`, `scratch`, `workflows` and `worktrees`, where the app keeps work.

The tasks start with the PC, run hidden as the existing user with limited rights (S4U: no stored password), and restart after a crash. The server listens on `127.0.0.1:47820` only.

## Install

These steps are only for a PC that has no MeshRouter yet. Over an installed one they replace the app
without backing up the chats, so use [`meshrouter.ps1 install`](../README.md#install-and-update) there,
which makes the backup first and stops if it fails.

Do this once, in an administrator PowerShell. You need Git and a clone of this repo. The commands use
`C:\src\Mesh-Router` for the clone.

1. Get Node and cloudflared. Download the Node 26.15.1 Windows x64 zip from
   [nodejs.org](https://nodejs.org/dist/v26.15.1/) and put its contents in `C:\meshrouter\node`, so that
   `C:\meshrouter\node\node.exe` exists. Download `cloudflared-windows-amd64.exe` (2025.7.0 or newer) from
   [Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
   and save it as `C:\meshrouter\bin\cloudflared.exe`.
2. Copy the source and build it:

   ```powershell
   if (Test-Path C:\meshrouter\t3) { throw 'MeshRouter is installed here. Use meshrouter.ps1 install.' }
   robocopy "C:\src\Mesh-Router\apps\ai\meshrouter" "C:\meshrouter\app\src" /MIR /XD node_modules dist
   $env:PATH = "C:\meshrouter\node;$env:PATH"
   node C:\meshrouter\node\node_modules\npm\bin\npm-cli.js install -g pnpm@12.26.0
   cd C:\meshrouter\app\src
   pnpm install --frozen-lockfile
   pnpm build
   ```

   `robocopy` ends with a code from 1 to 7 when it worked. Plain `pnpm build` works for both local
   use and the website.
3. To use the gate, save the tunnel token in `C:\meshrouter\secrets\tunnel-token`. See
   [`docs/guides/web-app.md`](../../../../docs/guides/web-app.md) for the full website setup.
4. Register the tasks, then check that both run and port 47820 is listed:

   ```powershell
   cd C:\src\Mesh-Router\apps\ai\ops\windows
   powershell -ExecutionPolicy Bypass -File .\install-service.ps1
   powershell -ExecutionPolicy Bypass -File .\status.ps1
   ```

## Update

<<<<<<< 4af0ab59
MeshRouter has no published releases, so it never updates itself. Running agents stop during an update.

1. In an administrator PowerShell, get the new source: `git pull` in the clone.
2. Stop the server. The task starts again every minute unless it is disabled, and ending it leaves Node
   running:

   ```powershell
   Stop-ScheduledTask 'MeshRouter Server'
   Disable-ScheduledTask 'MeshRouter Server'
   Get-Process node -ErrorAction SilentlyContinue | Where-Object Path -eq 'C:\meshrouter\node\node.exe' | Stop-Process -Force
   ```

3. Repeat step 2 of Install.
4. Repeat step 4 of Install. `install-service.ps1` enables the task again and starts it.

If the gate serves the app, deploy it from the same source too: see [`../../gate/README.md`](../../gate/README.md#deploy).
=======
Use `meshrouter.ps1 update`: see [`../README.md`](../README.md#install-and-update). Running agents stop
during an update. If the gate serves the app, deploy it from the same source too: see
[`../../gate/README.md`](../../gate/README.md#deploy).
>>>>>>> w/p-56

## AI accounts and skills

Sign in to Claude and ChatGPT on this PC. Open the model picker, then **Account**, then **Add account**.
Each computer needs its own sign-in. MeshRouter warns when it knows a sign-in is about to end.

Skills go in the folders each agent reads, such as `~\.agents\skills` for Codex and OpenCode. The
[`skills`](../../../../skills/README.md) folder in this repo has some to start with.

If this account's command prompt starts another program (`AutoRun` in the registry), tools that open a plain
`cmd.exe` can hang. The installer writes `npm.cmd` and `npx.cmd` launchers in `C:\meshrouter\node` that avoid it.
