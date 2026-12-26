# MeshRouter on the Windows PC

Everything lives in `E:\ai`. Nothing is added to the system PATH and no Windows account is created.

| Path | What |
|---|---|
| `E:\ai\projects`, `E:\ai\worktrees` | Your work. New and cloned projects start in `projects`. The uninstaller never deletes these |
| `E:\ai\memory` | Notes copied once from the Mac's Claude memory; `MEMORY.md` is the index. New notes on the Mac don't sync |
| `E:\ai\t3` | T3 server data (sessions, settings, signing keys), and projects made in the app (`projects`) |
| `E:\ai\app\src` | The server, built from `apps/ai/meshrouter` |
| `E:\ai\node`, `E:\ai\bin` | Portable Node 26.15.1 and cloudflared |
| `E:\ai\claude` | MeshRouter's own Claude Code. It uses your existing sign-in; the other install is untouched |
| `E:\ai\logs` | Logs, rotated at 10 MB |
| `E:\ai\secrets` | Tunnel token file, readable by you, SYSTEM and Administrators only |

Scripts (run in an administrator PowerShell with `-ExecutionPolicy Bypass -File`):

- `install-service.ps1`: registers the scheduled tasks `MeshRouter Server` and, once `E:\ai\secrets\tunnel-token` exists, `MeshRouter Tunnel`. Safe to run again.
- `status.ps1`: shows both tasks, the port and the last log lines.
- `uninstall.ps1`: removes the tasks. `-RemoveFiles` also removes the app, Node, cloudflared, agent programs, accounts, logs and secrets. `-RemoveData` also removes `E:\ai\t3`, except `projects`, `scratch`, `workflows` and `worktrees`, where the app keeps work.

The tasks start with the PC, run hidden as the existing user with limited rights (S4U: no stored password), and restart after a crash. The server listens on `127.0.0.1:47820` only.

## AI accounts and skills

Run `python3 send-accounts.py` on the Mac. It gives this PC the Mac's accounts and prints no secret; `--dry-run` shows what would go and `--logins` sends only the sign-ins.

| Agent | What is sent | How long it lasts |
|---|---|---|
| Claude | Short-lived access token, one folder per account | About 8 hours |
| Codex | Short-lived access token, one folder per account | Up to 10 days |
| Antigravity | The Google sign-in, for the two accounts with Gemini Pro | Renews itself |
| OpenCode | API keys, the first working one per service | Until revoked |

Claude and Codex keep their refresh token on the Mac, because two computers sharing one sign each other out. To make one last, sign in to that account on this PC (model picker, Account, Add account, or `claude auth login` with `CLAUDE_CONFIG_DIR` set to its folder). The script never replaces a sign-in made here. Accounts that are signed out on the Mac are turned off here. Keys for the `numes` service are never sent.

Skills go to one shared folder, `E:\ai\skills`. `~\.agents\skills` (Codex, OpenCode) and `~\.gemini\config\skills` (Antigravity) link to it, and each Claude account links every skill by name. Each computer lists only the skills it has. Claude and Antigravity accounts list them once a chat opens in a project.

`python3 send-skills.py` on the Mac adds the skills from all the Mac's accounts and plugins that the PC doesn't have yet; `--dry-run` shows what would go. It never replaces a skill already there, and leaves out ones made for macOS or for one app.

| Path | What |
|---|---|
| `E:\ai\accounts` | One folder per account |
| `E:\ai\skills` | The shared skills |
| `E:\ai\skill-plugins`, `E:\ai\agents` | Files some skills need, and Claude agents, linked into each Claude account |
| `E:\ai\skills-off` | Skills taken out of use (mesh and Mac-only ones) |
| `E:\ai\tools` | Codex, OpenCode and Antigravity programs |

This account's command prompt has `AutoRun = wsl.exe` set in the registry, so a plain `cmd.exe` opens WSL and waits. The installer writes `npm.cmd` and `npx.cmd` launchers in `E:\ai\node` that avoid it. Other tools that start a plain `cmd.exe` can still hang.
