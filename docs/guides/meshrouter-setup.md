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
MESHROUTER_GATE=0 pnpm build
```

```bash
pnpm start
```

`MESHROUTER_GATE=0` builds the app without the meshrouter.example.com sign-in. Without it you get the version
that only works behind that sign-in.

If `npm install -g` stops with `EACCES` on Linux or a Mac, your Node belongs to the whole system. Run it
again with `sudo` in front.

`pnpm start` opens the app in your browser and prints a `pairingUrl:` link in the terminal. The browser
page asks for a pairing token: open the printed link instead, and it lets that browser in. The link works
once, so don't share it. Keep the terminal open while you use the app, and press Ctrl+C there to stop it.
Then:

1. The first time, a Welcome page opens. Press **Set up** next to your agent and sign in with your own
   account. When it is ready, press **Start**.
2. Add a project: pick a folder with your code.
3. Open Settings, then Providers, and check that your agent shows as signed in.
4. Press **New**, choose a model, and send a message.

Your chats and settings are saved in `~/.t3`. If you also use T3 Code, start MeshRouter with its own
folder so that the two don't mix: `T3CODE_HOME=~/.meshrouter pnpm start`.

### On Windows

PowerShell can't put a setting in front of a command. Set it first, on its own line. Instead of the build
command above, run:

```powershell
$env:MESHROUTER_GATE = "0"
pnpm build
```

To start MeshRouter with its own folder:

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

## Work on it

| Task | Command, from `apps/ai/meshrouter` |
|---|---|
| Run with live reload | `MESHROUTER_GATE=0 pnpm dev` |
| Types, lint and format | `pnpm check` |
| Tests | `pnpm test` |

In PowerShell, run `$env:MESHROUTER_GATE = "0"` first and then `pnpm dev`.

Use a branch and a pull request for every change.

## Check this guide

The "Setup guide" workflow (`.github/workflows/setup-guide.yml`) follows the steps above on a clean Ubuntu
and a clean Windows computer, up to the page answering. Start it by hand: on GitHub, open **Actions**,
**Setup guide**, **Run workflow**. If you change a command here, change it there too.

It can't sign in or send a message. A person has to do that once on Windows and once on Linux, on a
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
| Mac app | `apps/ai/meshrouter/apps/mac` | A window for the hosted site. Its README has the build steps |
| iPhone app | `apps/ai/meshrouter/apps/mobile` | Needs Xcode, and a gate to sign in to |
| Apple Watch app | `apps/ai/meshrouter/apps/watch` | Built inside the iPhone app |
| Sign-in and proxy | `apps/ai/gate` | A Cloudflare Worker. Use your own Cloudflare and Firebase projects |
| Background services | `apps/ai/ops` | Keep the server and its tunnel running on a Mac or a Windows PC |

The Mac, iPhone and Watch apps point at an example address, `https://meshrouter.example.com`. To use them,
host your own gate:

1. In `apps/ai/gate/src/config.ts`, replace the example emails with your own. Only those can sign in.
2. In `apps/ai/gate/wrangler.jsonc`, set your own domain, Firebase values and Workers VPC service ids.
   They are placeholders here.
3. Follow [`apps/ai/gate/README.md`](../../apps/ai/gate/README.md) and
   [`apps/ai/ops/README.md`](../../apps/ai/ops/README.md).

Never commit a key, token, `.env` file, or your own emails, computer names and account names.
