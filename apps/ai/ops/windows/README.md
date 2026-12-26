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

## AI accounts and skills

Sign in to each AI account on this PC: open the model picker, then Account, then Add account. Don't copy a
sign-in from another computer. Two computers sharing one sign each other out.

Skills go in the folders each agent reads, such as `~\.agents\skills` for Codex and OpenCode. The
[`skills`](../../../../skills/README.md) folder in this repo has some to start with.

If this account's command prompt starts another program (`AutoRun` in the registry), tools that open a plain
`cmd.exe` can hang. The installer writes `npm.cmd` and `npx.cmd` launchers in `C:\meshrouter\node` that avoid it.
