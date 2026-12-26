# MeshRouter on the Windows PC

Everything lives in `C:\meshrouter`. Nothing is added to the system PATH and no Windows account is created.

| Path | What |
|---|---|
| `C:\meshrouter\projects`, `C:\meshrouter\worktrees` | Your work. New and cloned projects start in `projects`. The uninstaller never deletes these |
| `C:\meshrouter\t3` | T3 server data (sessions, settings, signing keys), and projects made in the app (`projects`) |
| `C:\meshrouter\app\src` | The server, built from `apps/ai/meshrouter` |
| `C:\meshrouter\node`, `C:\meshrouter\bin` | Portable Node 26.15.1 and cloudflared |
| `C:\meshrouter\claude` | MeshRouter's own Claude Code. It uses your existing sign-in; the other install is untouched |
| `C:\meshrouter\logs` | Logs, rotated at 10 MB |
| `C:\meshrouter\secrets` | Tunnel token file, readable by you, SYSTEM and Administrators only |

Scripts (run in an administrator PowerShell with `-ExecutionPolicy Bypass -File`):

- `install-service.ps1`: registers the scheduled tasks `MeshRouter Server` and, once `C:\meshrouter\secrets\tunnel-token` exists, `MeshRouter Tunnel`. Safe to run again.
- `status.ps1`: shows both tasks, the port and the last log lines.
- `uninstall.ps1`: removes the tasks. `-RemoveFiles` also removes the app, Node, cloudflared, agent programs, accounts, logs and secrets. `-RemoveData` also removes `C:\meshrouter\t3`, except `projects`, `scratch`, `workflows` and `worktrees`, where the app keeps work.

The tasks start with the PC, run hidden as the existing user with limited rights (S4U: no stored password), and restart after a crash. The server listens on `127.0.0.1:47820` only.

## AI accounts and skills

Sign in to each AI account on this PC: open the model picker, then Account, then Add account. Don't copy a
sign-in from another computer. Two computers sharing one sign each other out.

Skills go in the folders each agent reads, such as `~\.agents\skills` for Codex and OpenCode. The
[`skills`](../../../../skills/README.md) folder in this repo has some to start with.

If this account's command prompt starts another program (`AutoRun` in the registry), tools that open a plain
`cmd.exe` can hang. The installer writes `npm.cmd` and `npx.cmd` launchers in `C:\meshrouter\node` that avoid it.
