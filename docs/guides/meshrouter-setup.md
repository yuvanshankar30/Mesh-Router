# Set up MeshRouter (the new app)

MeshRouter is in [`apps/ai`](../../apps/ai/README.md). You run it on your own computer, with your own AI accounts. You don't need Yuvan's sign-in, keys or
computers, and this repo contains none of them.

## What you need

- macOS, Windows or Linux, and Git
- Node 26.15.1 and pnpm 12.26.0
- At least one agent program, installed and signed in: Claude Code, Codex, Antigravity or OpenCode

## Run it

```bash
git clone git@github.com:yuvanshankar30/Mesh-Router.git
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
that only works behind that sign-in. In Windows PowerShell, run `$env:MESHROUTER_GATE = "0"` first and
then `pnpm build`.

`pnpm start` prints a link and opens the app in your browser. The link lets that browser in, so don't
share it. Then:

1. Add a project: pick a folder with your code.
2. Open Settings, then Providers, and check that your agent shows as signed in.
3. Press **New**, choose a model, and send a message.

Your chats and settings are saved in `~/.t3`. If you also use T3 Code, start MeshRouter with its own
folder so that the two don't mix: `T3CODE_HOME=~/.meshrouter pnpm start`.

MeshRouter sends no usage data to anyone. See [what it collects and contacts](../../apps/ai/meshrouter/docs/user/telemetry.md).

## Update it

Stop MeshRouter, then in `apps/ai/meshrouter` run `git pull`, `pnpm install`, the build command above and
`pnpm start`. Don't use `npx t3` or T3 Code's installers: they install T3 Code, not MeshRouter.
MeshRouter's own `update` and `service install` commands refuse to run for the same reason.

## Work on it

| Task | Command, from `apps/ai/meshrouter` |
|---|---|
| Run with live reload | `MESHROUTER_GATE=0 pnpm dev` |
| Types, lint and format | `pnpm check` |
| Tests | `pnpm test` |

Use a branch and a pull request for every change.

## The other parts

| Part | Folder | What to know |
|---|---|---|
| Mac app | `apps/ai/meshrouter/apps/mac` | A window for the hosted site. Its README has the build steps |
| iPhone app | `apps/ai/meshrouter/apps/mobile` | Needs Xcode, and a gate to sign in to |
| Apple Watch app | `apps/ai/meshrouter/apps/watch` | Built inside the iPhone app |
| Sign-in and proxy | `apps/ai/gate` | A Cloudflare Worker. Use your own Cloudflare and Firebase projects |
| Background services | `apps/ai/ops` | Keep the server and its tunnel running on a Mac or a Windows PC |

The Mac, iPhone and Watch apps point at `https://meshrouter.example.com`, where only Yuvan can sign in. To use
them, host your own gate:

1. In `apps/ai/gate/src/config.ts`, replace the example emails with your own. Only those can sign in.
2. In `apps/ai/gate/wrangler.jsonc`, set your own domain, Firebase values and Workers VPC service ids.
   They are placeholders here.
3. Follow [`apps/ai/gate/README.md`](../../apps/ai/gate/README.md) and
   [`apps/ai/ops/README.md`](../../apps/ai/ops/README.md).

Never commit a key, token or `.env` file.
