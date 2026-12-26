# MeshRouter on the Windows PC

Everything lives in `E:\ai`. Nothing is added to the system PATH and no Windows account is created.

| Path | What |
|---|---|
| `E:\ai\projects`, `E:\ai\worktrees` | Your work. New and cloned projects start in `projects`. The uninstaller never deletes these |
| `E:\ai\memory` | Notes copied once from the Mac's Claude memory; `MEMORY.md` is the index. New notes on the Mac don't sync |
| `E:\ai\t3` | T3 server data (sessions, settings, signing keys), and projects made in the app (`projects`) |
| `E:\ai\app\src` | The server, built from `apps/ai/meshrouter` |
| `E:\ai\node`, `E:\ai\bin` | Portable Node 26.15.1 and cloudflared |
| `E:\ai\claude` | MeshRouter's own Claude Code. Each account has its own sign-in; the other install is untouched |
| `E:\ai\logs` | Logs, rotated at 10 MB |
| `E:\ai\secrets` | Tunnel token file, readable by you, SYSTEM and Administrators only |

Scripts (run in an administrator PowerShell with `-ExecutionPolicy Bypass -File`):

- `install-service.ps1`: registers the scheduled tasks `MeshRouter Server` and, once `E:\ai\secrets\tunnel-token` exists, `MeshRouter Tunnel`. Safe to run again.
- `status.ps1`: shows both tasks, the port and the last log lines.
- `uninstall.ps1`: removes the tasks. `-RemoveFiles` also removes the app, Node, cloudflared, agent programs, accounts, logs and secrets. `-RemoveData` also removes `E:\ai\t3`, except `projects`, `scratch`, `workflows` and `worktrees`, where the app keeps work.

The tasks start with the PC, run hidden as the existing user with limited rights (S4U: no stored password), and restart after a crash. The server listens on `127.0.0.1:47820` only.

## AI accounts and skills

Run `python3 send-accounts.py` on the Mac. It registers the Mac's accounts here with their settings, and sends the OpenCode keys and the skills. It sends no Claude, ChatGPT or Google sign-in and prints no secret. It ends with a list of the Claude and ChatGPT accounts that still need a sign-in on this PC; `--dry-run` shows what would go.

Then sign in to each account once, for this PC. Either way you finish in your browser:

- In MeshRouter: Settings, Providers, this PC, the account, **Sign in**. Antigravity accounts sign in only here.
- On the Mac: `sign-in.sh pc claude <name>` or `sign-in.sh pc chatgpt <name>`, as the list shows.

Two computers must not share one renewal key (refresh token): when one renews a ChatGPT sign-in, the other [can no longer renew](https://learn.chatgpt.com/docs/auth/ci-cd-auth.md). So each computer signs in by itself.

| Agent | Where this PC keeps its sign-in | How it renews |
|---|---|---|
| Claude | `.credentials.json` in the account's folder ([docs](https://code.claude.com/docs/en/authentication#credential-management)) | By itself, up to a fixed end date. Using it does not move that date: [sign in again before it](https://code.claude.com/docs/en/authentication#check-when-a-stored-login-ends) |
| ChatGPT (Codex) | `auth.json` in the account's folder ([docs](https://learn.chatgpt.com/docs/auth)) | By itself while in use. No end date is given, but it can be [revoked or expire](https://learn.chatgpt.com/docs/auth/ci-cd-auth.md). One `auth.json` per computer |
| Antigravity | The account's folder in `E:\ai\t3\userdata\providers` | Google's [sign-in page](https://antigravity.google/docs/cli/install) does not say how it renews or when it ends, so MeshRouter cannot warn |
| OpenCode | API keys in `E:\ai\accounts\opencode` | Nothing to renew: they work until revoked. Its other sign-ins are not sent |

**Warnings.** MeshRouter shows a warning on the account, in Settings and above the chat on the web, 7 days before a Claude sign-in ends, and 1 day before a copied Claude or ChatGPT sign-in ends. It needs usage access on the account, which `send-accounts.py` turns on. It reads only the end time and whether there is a renewal key. It cannot warn about a sign-in that the service ends early.

**Stopgap.** `python3 send-accounts.py --logins` lends this PC the Mac's short access tokens, without the renewal key, for accounts not signed in here. Claude's works for about 8 hours and ChatGPT's for up to 10 days; then it stops. It never replaces a sign-in made here.

**Moving from copied sign-ins.** Earlier versions copied the whole Google sign-in. In each Antigravity account on this PC, sign out and sign in again, so that it stops sharing the Mac's key. Signing out may also end the Mac's copy (Google does not say): if the Mac then asks, sign in there too. Do the same for any OpenCode sign-in that is not an API key.

Accounts that are signed out on the Mac are turned off here, unless this PC has its own sign-in. Keys for the `numes` service are never sent.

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
