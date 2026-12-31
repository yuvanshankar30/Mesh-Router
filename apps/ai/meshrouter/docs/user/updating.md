# Updating MeshRouter

MeshRouter has no published releases. You run it from the source code, so you update it there too. It never downloads or installs an update by itself.

## Update

Stop MeshRouter, then run this in `apps/ai/meshrouter`:

```bash
git pull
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

The [setup guide](https://github.com/yuvanshankar30/Mesh-Router/blob/main/docs/guides/meshrouter-setup.md) explains each step, and the Windows version of the build command. Update every computer that runs MeshRouter: the app and its server must be close in version.

## Why some update commands refuse to run

MeshRouter has no published releases. A download, from GitHub, npm or a mirror, would be someone else's program, and installing it would replace MeshRouter.

So these stop with a message and install nothing:

- `meshrouter update`
- `meshrouter service install` and `meshrouter service update`
- updates sent to this server from another app

`meshrouter up` carries on, but reports that the background service could not be set up.

To keep MeshRouter running in the background, use the scripts in [`apps/ai/ops`](https://github.com/yuvanshankar30/Mesh-Router/blob/main/apps/ai/ops/README.md).

## Continue chats after restarts

**Continue after restart** (in the phone app under **Settings → Maintenance**) is on by default. After an update, crash, or reboot (once MeshRouter starts again), supported active chats automatically resume—and chats waiting on subagents or monitors are woken and notified that background work stopped.

- Chats waiting for your approval/answer/secret—or archived, snoozed, or settled—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the chat waits for your next message.
- Updating from V1? Read [Chats from older MeshRouter versions](./thread-migration.md).

## Update providers

On the web and in the Mac app, press the update button at the bottom of the sidebar: it updates every provider that has a newer version, on all connected computers. On the phone, open an account in **Settings → Providers** and tap its update. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in the phone app's **Settings → Maintenance** must be enabled to fetch model catalog updates.)

Turn on **Automatically update provider CLIs** (**Automatic updates** in the phone app, under **Settings → Providers**) to install compatible updates per computer when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Troubleshooting

- **Version mismatch**: Update the side (app or server) that the notice names.
- **You also use the program MeshRouter was made from**: MeshRouter opens that program's data folder if it finds one and has none of its own yet. Give MeshRouter its own folder: `MESHROUTER_HOME=~/.meshrouter pnpm start`.

### Update refused: old service launcher

This message comes from the background service of the program MeshRouter was made from, not from MeshRouter. Update that program with its own command, or start MeshRouter with its own folder as shown above.
