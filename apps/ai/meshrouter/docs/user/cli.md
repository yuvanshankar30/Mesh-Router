# CLI reference (`t3`)

> MeshRouter has no published releases, so the install and update commands of `t3` do not apply: to run or update it, follow [the setup guide](../../../../../docs/guides/meshrouter-setup.md) and use the [install scripts](../../../ops/README.md).

The `t3` command runs and manages MeshRouter servers, background services, remote access, chats, workflows, and diagnostics. Run `t3 --help` or `t3 <command> --help` for full flags.

MeshRouter runs from source and installs no `t3` command. Where this page shows `t3`, run `node apps/server/dist/bin.mjs` in `apps/ai/meshrouter`. See [Command line](./install.md#command-line).

## Running and connecting

| Command                  | Description                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `t3 [path]` / `t3 start` | Start a foreground server and open the web app (optionally in a project directory).                          |
| `t3 serve`               | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`). |
| `t3 up`                  | Interactive setup for remote access (LAN) plus background service (`--lan`, `--no-lan`, `--yes`).            |
| `t3 status`              | Show how other devices can reach this computer (`--json`).                                                   |
| `t3 pair`                | Generate a one-time pairing URL / QR code (`--tailscale`, `--address URL`, `--scope <scope>`).               |

## Background service and updates

| Command        | Description                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `t3 service`   | Manage the background service (`status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). `install` refuses: use `meshrouter.sh install` or, on Windows, `meshrouter.ps1 install` from the [install scripts](../../../ops/README.md). |
| `t3 update`    | Refuses to run: MeshRouter publishes no releases. See [Updating MeshRouter](./updating.md).                                                                                                                                                                                          |
| `t3 install`   | Does not apply: MeshRouter installs no `t3` command. Use the same [install scripts](../../../ops/README.md).                                                                                                                                                                         |
| `t3 uninstall` | Remove the launcher, background service, and downloaded versions (keeps `~/.t3/userdata` and `service.env`).                                                                                                                                                                         |

## Chats, projects, and workflows

| Command       | Description                                                                                                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t3 thread`   | Script chats on this computer (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Scripts](./outside-agents.md#scripts-t3-thread). |
| `t3 project`  | Manage projects on this computer (e.g. `t3 project add <path> --track <folder>`).                                                                                                                                                                    |
| `t3 workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                               |

## Computers, auth, themes, and policy

| Command          | Description                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t3 environment` | Name this computer on every device (`t3 environment name "Big Box"`, `--reset`), or link peer computers (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `t3 auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`).                                                                                              |
| `t3 theme`       | Manage computer themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#computer-themes).                                                                        |
| `t3 policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                         |

## Diagnostics and maintenance

| Command            | Description                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `t3 backup`        | Back up this computer's chats (`--out`, `--keep`). See [Back up and restore](./backup-and-restore.md).     |
| `t3 restore`       | Check a backup (`--check`) and restore it into a new or empty folder (`<backup> --into <folder>`).         |
| `t3 doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `t3 browser setup` | One-time Linux setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.        |
| `t3 browser open`  | Open a URL in the chat's built-in browser or the default browser; Linux terminals use it as `BROWSER`.     |
| `t3 trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `t3 triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the MeshRouter triage playbook.            |
| `t3 feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
