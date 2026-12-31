# CLI reference (`meshrouter`)

> MeshRouter has no published releases, so the install and update commands of `meshrouter` do not apply: to run or update it, follow [the setup guide](../../../../../docs/guides/meshrouter-setup.md) and use the [install scripts](../../../ops/README.md).

The `meshrouter` command runs and manages MeshRouter servers, background services, remote access, chats, workflows, and diagnostics. Run `meshrouter --help` or `meshrouter <command> --help` for full flags.

MeshRouter runs from source and installs no `meshrouter` command. Where this page shows `meshrouter`, run `node apps/server/dist/bin.mjs` in `apps/ai/meshrouter`. See [Command line](./install.md#command-line).

## Running and connecting

| Command                                  | Description                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `meshrouter [path]` / `meshrouter start` | Start a foreground server and open the web app (optionally in a project directory).                          |
| `meshrouter serve`                       | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`). |
| `meshrouter up`                          | Interactive setup for remote access (LAN) plus background service (`--lan`, `--no-lan`, `--yes`).            |
| `meshrouter status`                      | Show how other devices can reach this computer (`--json`).                                                   |
| `meshrouter pair`                        | Generate a one-time pairing URL / QR code (`--tailscale`, `--address URL`, `--scope <scope>`).               |

## Background service and updates

| Command                | Description                                                                                                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `meshrouter service`   | Manage the background service (`status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). `install` refuses: use `meshrouter.sh install` or, on Windows, `meshrouter.ps1 install` from the [install scripts](../../../ops/README.md). |
| `meshrouter update`    | Refuses to run: MeshRouter publishes no releases. See [Updating MeshRouter](./updating.md).                                                                                                                                                                                          |
| `meshrouter install`   | Does not apply: MeshRouter installs no `meshrouter` command. Use the same [install scripts](../../../ops/README.md).                                                                                                                                                                 |
| `meshrouter uninstall` | Remove the launcher, background service, and downloaded versions (keeps `~/.meshrouter/userdata` and `service.env`).                                                                                                                                                                 |

## Chats, projects, and workflows

| Command               | Description                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `meshrouter thread`   | Script chats on this computer (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Scripts](./outside-agents.md#scripts-mesh-thread). |
| `meshrouter project`  | Manage projects on this computer (e.g. `meshrouter project add <path> --track <folder>`).                                                                                                                                                              |
| `meshrouter workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                 |

## Computers, auth, themes, and policy

| Command                  | Description                                                                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meshrouter environment` | Name this computer on every device (`meshrouter environment name "Big Box"`, `--reset`), or link peer computers (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `meshrouter auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`).                                                                                                      |
| `meshrouter theme`       | Manage computer themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#computer-themes).                                                                                |
| `meshrouter policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                 |

## Diagnostics and maintenance

| Command                    | Description                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `meshrouter backup`        | Back up this computer's chats (`--out`, `--keep`). See [Back up and restore](./backup-and-restore.md).     |
| `meshrouter restore`       | Check a backup (`--check`) and restore it into a new or empty folder (`<backup> --into <folder>`).         |
| `meshrouter doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `meshrouter browser setup` | One-time Linux setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.        |
| `meshrouter browser open`  | Open a URL in the chat's built-in browser or the default browser; Linux terminals use it as `BROWSER`.     |
| `meshrouter trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `meshrouter triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the MeshRouter triage playbook.            |
| `meshrouter feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
