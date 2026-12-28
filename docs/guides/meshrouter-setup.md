# Set up MeshRouter (the new app)

MeshRouter is in [`apps/ai`](../../apps/ai/README.md). You run it on your own computer, with your own AI accounts. This repo contains nobody's sign-in, keys or
computers. Keep yours out of it too.

## What you need

- macOS, Windows or Linux, and [Git](https://git-scm.com/downloads). On Linux, `curl` too: MeshRouter uses it to
  install an agent
- [Node](https://nodejs.org/en/download) 26.15.1. Check it with `node -v`: the Node in a Linux system's own
  packages is often older. The steps below install pnpm 12.26.0
- An account for at least one agent: Claude Code, Codex, Antigravity or OpenCode. MeshRouter can install
  the first three for you. Install and sign in to OpenCode yourself

## Run it

Run these in a terminal, one at a time. On Windows, use PowerShell and read [On Windows](#on-windows) first.

```bash
git clone https://github.com/yuvanshankar30/Mesh-Router.git
```

```bash
cd Mesh-Router/apps/ai/meshrouter
```

```bash
npm install -g pnpm@12.26.0
```

```bash
pnpm install
```

```bash
pnpm build
```

```bash
pnpm start
```

Plain `pnpm build` works for both local use and the website. When you prepare the website,
`pnpm assets` marks the pages it serves.

If `npm install -g` stops with `EACCES` on Linux or a Mac, your Node belongs to the whole system. Run it
again with `sudo` in front.

`pnpm start` opens the app in your browser and prints a `pairingUrl:` link in the terminal. The browser
page asks for a pairing token: open the printed link instead, and it lets that browser in. The link works
once, so don't share it. Keep the terminal open while you use the app, and press Ctrl+C there to stop it.
Then:

1. Set up your agents on the first page (press **Set up** next to your agent and sign in with your own
   account), or press **Set up a provider** in the message box. Check that yours shows as signed in.
2. Add a project: pick a folder with your code.
3. Press **New**, choose a model, and send a message.

Your chats and settings are saved in `~/.t3`. If you also use T3 Code, start MeshRouter with its own
folder so that the two don't mix: `T3CODE_HOME=~/.meshrouter pnpm start`.

MeshRouter sends no usage data to anyone. See [what it collects and contacts](../../apps/ai/meshrouter/docs/user/telemetry.md).

To see or end a browser's session on this server, run these from `apps/ai/meshrouter` (add
`--base-dir ~/.meshrouter` if you use that folder):

```bash
node apps/server/dist/bin.mjs auth session list
node apps/server/dist/bin.mjs auth session revoke <session-id>
```

### On Windows

PowerShell can't put a setting in front of a command. Set it first, on its own line. To start
MeshRouter with its own folder:

```powershell
$env:T3CODE_HOME = "$HOME\.meshrouter"
pnpm start
```

A setting lasts until you close that PowerShell window.

If `npm` or `pnpm` stops with "running scripts is disabled on this system", allow scripts for your own
Windows account, then try again:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## Update it

Stop MeshRouter, then in `apps/ai/meshrouter` run `git pull`, `pnpm install`, the build command above and
`pnpm start`. Don't use `npx t3` or T3 Code's installers: they install T3 Code, not MeshRouter.
MeshRouter's own `update` and `service install` commands refuse to run for the same reason.

## Work on it

| Task | Command, from `apps/ai/meshrouter` |
|---|---|
| Run with live reload | `pnpm dev` |
| Types, lint and format | `pnpm check` |
| Tests | `pnpm test` |

Use a branch and a pull request for every change.

### Check a change before you merge

Checks run on GitHub for every pull request and every push to `main`. `./checks.sh` runs the same
checks on your computer, from the root of the repo, plus the Apple parts, which need a Mac:

| What | Command |
|---|---|
| Only some parts | `./checks.sh types-web web` |
| The Watch, Mac and iPhone apps | `./checks.sh apple` |
| Everything | `./checks.sh all` |
| The list of parts | `./checks.sh` |

It prints one PASS or FAIL line per part, and a part that could not run counts as FAIL. Write in the
pull request which parts you ran and what they said.

- It needs the Node and pnpm versions above. The Apple parts need a Mac with Xcode, and `iphone` also
  needs CocoaPods.
- `iphone` creates `apps/ai/meshrouter/apps/mobile/ios`, or updates the one you have. Git ignores it.

## Check this guide

The "Setup guide" workflow (`.github/workflows/setup-guide.yml`) follows the steps above on a clean Ubuntu
and a clean Windows computer, up to the page answering. Start it by hand: on GitHub, open **Actions**,
**Setup guide**, **Run workflow**. If you change a command here, change it there too.

To run the same smoke check on your own computer after building in `apps/ai/meshrouter`:

```bash
node ../../../.github/scripts/check-setup-guide.mjs
```

It starts `pnpm start` with a temporary `T3CODE_HOME` on a free port (`T3CODE_NO_BROWSER=true`,
`T3CODE_TELEMETRY_ENABLED=false`), waits for `pairingUrl:`, checks that `/` returns
`<title>MeshRouter</title>` and serves the app's module script, stops the server, deletes the
temporary folder, and hides the pairing link from its output.

The script can't sign in or send a message. A person has to do that once on Windows and once on Linux, on a
computer that has not run MeshRouter before:

1. Follow [Run it](#run-it) from the first command, and write down any step that fails or is missing here.
2. On the Welcome page, set up one agent and sign in with your own account.
3. Add an empty test folder as a project.
4. Press **New**, choose a model, send `Reply with the word hello`, and wait for the answer.
5. Write the system, its version, the agent and the result in issue #33. Leave out the pairing link, your
   account name and the chat.

## The other parts

| Part | Folder | What to know |
|---|---|---|
| Mac app | `apps/ai/meshrouter/apps/mac` | Opens this Mac's own server by itself; add a website to reach all computers |
| iPhone app | `apps/ai/meshrouter/apps/mobile` | Needs Xcode, and a website (gate) to connect with a code |
| Apple Watch app | `apps/ai/meshrouter/apps/watch` | Built inside the iPhone app |
| Sign-in and proxy | `apps/ai/gate` | A Cloudflare Worker. Use your own Cloudflare and Firebase projects |
| Background services | `apps/ai/ops` | Keep the server and its tunnel running on a Mac or a Windows PC. One command installs or updates them |

The iPhone and Watch apps point at an example address, `https://meshrouter.example.com`, and the Mac app
at no website, until you build them with your own. Build them
from source on a Mac: [Mac app](../../apps/ai/meshrouter/apps/mac/README.md#build) and
[iPhone and Watch](../../apps/ai/ops/install-iphone.sh) (free Apple ID, lasts 7 days; run again to renew).
See [apple-release.md](apple-release.md) for the limits.

You don't need a website to use MeshRouter on one computer. The iPhone and Watch apps do need it.
To set up your own website, follow [Set up your own web app](web-app.md). It walks through your own
Google sign-in, one settings file with your own details (`apps/ai/settings.json`, which Git ignores), the
computer tunnels and secrets, and connecting each device with a code. You can also make a
[separate test site](../../apps/ai/gate/README.md#separate-test-site-and-rollback) and try changes there first.

Never commit a key, token, `.env` file, or your own emails, computer names and account names.
