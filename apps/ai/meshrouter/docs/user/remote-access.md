# Remote access

Drive MeshRouter from your phone, browser (`meshrouter.example.com`), or another computer while your agents run on their own computer. That computer must stay awake and running while you work.

**Commands for a background server.** A server installed with the one install command keeps its data in its own folder. Add that folder to every `node apps/server/dist/bin.mjs` command on this page except `serve`, which starts another server, or the command reads other, empty data: `--base-dir "$HOME/Library/Application Support/MeshRouter/runner/data"` on a Mac, `--base-dir ~/.local/share/meshrouter/runner/data` on Linux, `--base-dir C:\meshrouter\data` on Windows. An older install keeps the folder it has; its `status` command shows it.

## Name your computers

Computers use their computer's name. To rename one on every device, run `node apps/server/dist/bin.mjs environment name "Big Box"` on that computer from `apps/ai/meshrouter`, or set `"environmentName"` in its `userdata/settings.json`. Connected devices show the new name right away.

## Pair over a LAN or private network

No website is needed. Run these commands on that computer, from `apps/ai/meshrouter`.

1. **Let other devices reach the computer.** This is off until you turn it on. Stop a running server and start `node apps/server/dist/bin.mjs serve --lan`, or for the background server [let your network in](../../../ops/README.md#phones-on-your-network). For Tailscale, see below.
2. **Pair.** In that computer's web app, open the account menu and choose **Connect a phone** for a QR code and **Copy link**, or run `node apps/server/dist/bin.mjs pair` for one in the terminal.

- **From another computer**: in its web app, open the account menu, choose **Computers** and paste the link. A page served over HTTPS cannot reach a plain HTTP address.
- **Your website (`meshrouter.example.com`)**: takes no pairing links. It reaches computers through [their tunnels](../../../../../docs/guides/web-app.md).
- **Plain HTTP on a LAN is not encrypted.** Use it only on a network you trust. Tailscale HTTPS is safer.
- **Session lifetime**: Paired devices stay signed in while active; sessions unused for 30 days must re-pair.

### Reach one computer several ways

A computer can have multiple routes (LAN, Tailscale, VPN, public URL). MeshRouter learns LAN and Tailscale routes from any computer that lets other devices reach it. It reconnects over the route that worked last, then moves to a higher-priority route once that one is connected, so switching never interrupts your work.

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

Run `node apps/server/dist/bin.mjs serve --tailscale-serve`, and **Connect a phone** shows the Tailscale address. Or leave a running server as it is and run `node apps/server/dist/bin.mjs pair --tailscale`, which prints its own QR code (use `--tailscale-serve-port` if 443 is taken; remove with `tailscale serve --https=443 --set-path=/ off`).

### Balance new chats across computers

With two or more connected computers, new chats in a shared project can pick a computer by themselves (**Load
balancing**, kept per client). This build has no page to turn it on.

### Computers that are often offline

MeshRouter learns which computers stay online. A computer that is online less than 22 hours on most days, such as a laptop, counts as often offline after two days of use. While another computer is connected or connecting, mobile loads without waiting for it and does not report it as failing to connect. Load balancing picks it only when no other computer can take the chat, also while it is online. There is no setting.

## Browser on a remote computer

Browser tabs belong to one computer so you and your agents share them from any device.

- **Streaming**: Web and mobile stream tabs from that computer.
- **Open on this device (mobile)**: Tap **Open on this device** on a streamed `localhost` tab or long-press a `localhost` link in chat for native touch scrolling.
- **Disable preview tunnel**: In the phone app, turn off **Settings → Sharing & access → Preview tunnel** for that computer (or via [managed policy](./managed-policy.md#other-capabilities)) to disable **Open on this device** (streamed tabs continue working).
- **Take control**: Click **Take control** before typing into an agent's tab, and release control when done.
- **Local servers**: MeshRouter lists listening ports from your terminals and agents as `http://localhost:<port>` (set a script's **Preview URL** for HTTPS or subpaths). Disable discovery with `MESHROUTER_PORT_DISCOVERY=0`.

### Browser setup

The first server browser tab downloads ~120 MB headless Chromium (shared with [HTML renders](./html-renders.md)). On Ubuntu 23.10+ or minimal Linux containers, run the one-time setup command on that computer:

```sh
sudo meshrouter browser setup
```

This installs an AppArmor profile for Chrome's sandbox plus missing libraries and fonts. Never run the MeshRouter server as root (Chrome's sandbox rejects root); if sandboxing is impossible on your computer, set `MESHROUTER_SERVER_BROWSER_SANDBOX=0` in the server environment and restart.

## Link another computer

Link two MeshRouter computers so agents on one can launch, message, delegate to, and manage chats on the other.

1. On the source computer, from `apps/ai/meshrouter`, run `node apps/server/dist/bin.mjs environment link <address> --pairing-code <code> --access <mode>`. Use `--from <file>` to link several. Update both computers first: older versions refuse links unless `"linkedEnvironmentsEnabled": true` is in `userdata/settings.json`.
2. Links are one-way and do not chain. Link from the other computer too for two-way. Links expire after 30 days of inactivity. End one with `node apps/server/dist/bin.mjs environment unlink <environment-id>` (ids are in `environment list`).

- **Access boundary**: Agents never get more permissions on the target than the link's access level or their own chat mode. Below Full access, linked agents can only modify chats they started and skip project setup scripts.
- **Delegation**: Agents can target a linked computer with `delegate_task`, or ask you to link an unlinked computer via an in-thread approval card.

### Read a linked computer's chats

Open a delegated task or chat link on a linked computer to follow it live (read-only) in the right panel without pairing your client directly. Click **Connect to interact** to pair and take action (one-click if the link has Full access and you can manage access). Files, images, and HTML renders stay on the remote computer until you connect directly.

### Continue a chat on another computer

A chat can move to a linked computer with its messages and its code: commits you have not pushed, uncommitted edits and new files. Choose **Continue on another computer** from the chat's menu or the command palette (the chat's long-press menu on mobile), then pick the computer. The chat has to be idle.

You can also tell the agent to move it, for example "I need to wrap up, move this to my VPS". The agent can only ask: a card in the chat lets you pick the computer and confirm, or decline. Once you accept, the agent finishes its reply, then the chat moves and picks up where it said it would. Sending a message before then cancels the move.

If you choose a computer this app is connected to and it still needs a link, you can set up that link from the move card. If the project is missing, choose **Add project and move** to clone it on the destination as part of the move.

A **No project** chat continues in its own new folder under **No project** on the other computer. Update MeshRouter on both computers first. The folder can contain up to 10,000 files and folders and must fit in a 50 MiB transfer. Files excluded by `.gitignore`, `.env` files and their variants, and `node_modules` stay behind. The move stops if the folder contains links, special files, nested Git repositories, or names with colons or backslashes. If the other computer treats two names as the same file, the move also stops. In both cases the original chat stays active.

A Git checkout continues in a new worktree of the project with the same repository. After either kind of move, the copy here becomes read-only with a way to open it there.

If the chat's branch is already checked out on the other computer, that checkout is left alone and the new worktree starts without a branch, on the chat's commit. Scheduled tasks that send to the chat stay on this computer and turn off the next time they run, so create them again on the other computer. Ignored files such as `.env` stay behind, and a move larger than 50 MB asks you to push the branch first. A long chat arrives with its most recent messages. Submodules are checked out on the other computer from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip**—commit the parent gitlink change or choose another submodule setting on the other computer), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

If the other computer's branch is not checked out there and has commits this one lacks, the move is refused and nothing changes on either side. Outside **No project**, the chat's folder must be a Git repository with at least one commit.

Update MeshRouter on both computers before moving a chat with Git LFS files or subagent branches. Stage any renames, copies or deletions of LFS files before moving. Commit and push new or changed LFS content first. LFS files inside a submodule cannot move.

Git LFS files arrive as pointers. To download their contents, the other computer needs Git LFS installed and a trusted LFS endpoint. If the agent cannot verify the endpoint, it will ask you to confirm it before downloading.

Let subagents finish or stop them before moving. Their chats stay on the original computer. The chat brings their tasks and last reports, with shorter summaries for older tasks when space is limited.

If a subagent’s separate checkout has only pushed commits that the chat’s branch lacks, the report gives the remote commit. Unpushed work travels as a branch named `meshrouter/moved/…`. Its last commit includes any uncommitted changes. If the staged version differed, the preceding commit preserves it. These branches travel with the chat on later moves. The report lists work left behind, for example when a checkout contains unpushed LFS files or the bundle would exceed 50 MB.

If the other computer has one of these subagent branches checked out at a different commit, the move is refused. Switch that worktree to another branch before you try again.

Over a link with less than full access, the chat arrives limited the way that link's delegated work is: it runs at most in the link's mode, and its agent cannot change your other chats there or use that computer's links. Moving it from an app that is also connected to the other computer lifts this. Otherwise open the chat there and choose **Make it a normal chat**.

## Manage or revoke access

On that computer, open the account menu, choose **Connect a phone** and click **Remove** next to a device under **Connected devices**. It is signed out right away. Under **Computers**, **Remove** only forgets a computer in that browser.

From `apps/ai/meshrouter`, `node apps/server/dist/bin.mjs auth session list` shows every session and `node apps/server/dist/bin.mjs auth session revoke <session-id>` ends one. See `node apps/server/dist/bin.mjs auth --help` for pairing links.

- **Scoped tokens**: Pass `--scope <scope>` (repeatable) to `node apps/server/dist/bin.mjs pair`, `auth pairing create`, or `auth session issue` to restrict permissions (e.g. `orchestration:read`, `source-control:write`, `filesystem:read`, `filesystem:write`, `terminal:operate`, `relay:configure`). Re-pair with a fresh link to change an existing client's scopes.
- Treat pairing URLs and codes as passwords—never paste them into logs or screenshots.

## Troubleshooting

See [Outside agents](./outside-agents.md) for MCP connections.

## Check a delegated job on two computers

1. Update both computers and link A to B. Add the same Git repository as a project on each.
   B uses its remote's default branch, falling back to its checkout when there is no remote
   default. Fetch that branch on A before you start.
2. Ask the lead on A to check `orchestrator_capabilities` on B and use `delegate_task` with
   B's `target.environmentId`, `target.providerInstanceId`, model, a unique `clientRequestId`
   and `isolation: "worktree"`. Ask the helper to make a small edit and commit it.
3. Before sending the task, A checks B's project folder, account, model and tools. For a worktree,
   it checks Git, fetches the base branch on B and checks its newest commit, which A must also
   have. If B's remote does not answer within 10 seconds, B uses the commit it fetched last. If a
   check fails, fix the named problem first. The worktree starts at the checked commit.
4. Check `task_status` on A for the helper's answer and **Returned branch**. Inspect it with
   `git show <returned-branch>`. The branch is under `meshrouter/delegated/`. A keeps its
   current checkout and any uncommitted edits. A shared checkout on B sends no branch back.

### If B goes offline

A gives B up to 10 seconds to answer a status check. An offline summary with
`workState: "working"` means A cannot confirm the outcome. B may still be working. A keeps
following the same chat. In the same lead session, repeating the same request ID looks up
the recorded task even while B is offline.

If B stops answering while the task is being sent, A says that the outcome is unknown and keeps
asking B in the background. Repeat the **same** request ID to look up the task. A new request ID
could start it twice.

Updating B stops linked turns that are running there.

If B slept, wake it and let the original task finish. If MeshRouter on it crashed during the task,
B leaves the interrupted turn stopped after restart. Check the final status and B's worktree
before starting a replacement with a **new** request ID. A disconnected computer cannot
confirm a stop.

If the link was removed, restore it to follow the chat. If the branch cannot be returned
(for example, the bundle exceeds 4 MiB), open the named chat on B, commit any remaining
changes, push a new branch to a shared Git remote, then fetch it on A.

### Run the two-server test

From the repository root with dependencies installed, run

```sh
cd apps/ai/meshrouter/apps/server
pnpm exec vp test run --maxWorkers=2 scripts/linked-delegation.test.ts src/peer/RemoteDelegation.test.ts
```

The test uses two local servers with separate homes, loopback ports and Git clones.
It links them through the CLI and uses the replay agent without an AI account. It kills
the helper server after a commit, restarts it and checks the retry's branch and commit ID.
