# Running MeshRouter in the background

Run MeshRouter's server in the background on a Mac, Linux or Windows computer, so it stays reachable without a
terminal open.

## One script for each system

Run one of these from your MeshRouter folder, with a word after it:

| System  | Command                                                                                  |
| ------- | ---------------------------------------------------------------------------------------- |
| Mac     | `apps/ai/ops/mac/meshrouter.sh WORD`                                                     |
| Linux   | `apps/ai/ops/linux/meshrouter.sh WORD`                                                   |
| Windows | `powershell -ExecutionPolicy Bypass -File apps\ai\ops\windows\meshrouter.ps1 WORD`        |

| Word                 | What it does                                                             |
| -------------------- | ------------------------------------------------------------------------ |
| `install`            | Builds the server and keeps it running.                                  |
| `status`             | Says whether it runs and answers.                                        |
| `update`             | Backs up the chats, then puts the newer version in place.                |
| `undo`               | Goes back to the version before.                                         |
| `link`               | Shows a QR code, a link and a code for a phone or another computer.      |
| `link --tailscale`   | The same, over Tailscale. On Windows: `link -Tailscale`.                 |
| `link --address URL` | The same, with an address of your own. On Windows: `link -Address URL`.  |
| `lan on`, `lan off`  | Lets devices on your network reach the server, or stops that.            |
| `uninstall`          | Removes the program.                                                     |

The [install guide for the scripts](../../../ops/README.md#install-and-update) says what each one needs and keeps.

The `t3 up`, `t3 service install` and `t3 update` commands need published releases. MeshRouter publishes none, so
they refuse to run.

## Local network access

Plain `install` keeps the server on the computer itself. `lan on` opens it to your network. The connection is plain
HTTP, so turn it on only on a network you trust. Tailscale is the safer way: see [Remote access](./remote-access.md).

## Configure the service environment

`service.env` is read only by a service that `t3 service install` made. The server these scripts set up does not
read it. For a setting that needs an environment variable, start the server by hand from a shell that has it:

```sh
node apps/server/dist/bin.mjs serve
```

## Platform support

- **Mac**: Starts at login and stops at logout. Keep the Mac logged in and awake for unattended access. When macOS
  asks whether MeshRouter may open a folder such as Desktop, answer it at the Mac.
- **Linux**: Needs systemd user services. Lingering keeps the server running after you sign out. If the script
  could not turn it on, run `sudo loginctl enable-linger NAME`, with your user name.
- **Windows**: A scheduled task that starts with the PC.

## Keep an eye on the computer

When the host is in trouble, the sidebar (or a pill at the bottom of the thread
list on mobile) says so: **Low on memory** (this can happen before
memory runs out), **Almost out of disk space** (where MeshRouter keeps its data and
worktrees), **Machine overloaded** (work waiting for a CPU), or **Disk I/O waits**
(some tasks are waiting for disk reads or writes).
A machine that is merely busy shows nothing. With several machines in trouble,
one notice covers them all. On Linux the warning names the agents using the most
memory or CPU, and you can force stop one there to free the machine for the
rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow
(on mobile, swipe the pill away to hide it until the problem clears). Hiding
lasts only on that device, and a different problem always shows. A notice hidden
until the problem clears also shows again if the problem comes back later, or if
no device was connected to that machine for a while. The thread warning icons
stay. A machine running an older MeshRouter
can't tell when a problem clears, so there only the timed choices are
offered and a swipe hides the pill for an hour.

## Reclaim database space

MeshRouter automatically prunes old internal history while keeping conversations. To keep large databases small, turn on the phone app's **Settings → Labs → Delete old tool calls** on each machine. Once its database passes 1 GiB, MeshRouter then permanently deletes tool calls, their output and reasoning that nobody has needed for a while:

- **Subagents:** after 2 days without activity. The parent thread keeps the prompt and the answer.
- **Other threads:** after 30 days without activity.
- **Compacted threads:** 2 days after a compaction, long tool input and output from before it goes. The calls stay with the start and end of a long input, and commands keep the last 2,000 characters of their output.

Messages, answers, plans, failed steps, checkpoints, rendered pages, side chats and anything a live fork still shows stay. Turning it off stops the deletion but does not bring anything back. The provider's own session files are separate and are not changed.

With or without it, very long tool input and output is shortened when it is saved.

MeshRouter returns freed space to the disk in the background while you keep working. With 1 GiB or more to return, that takes minutes to a few hours. To get it back at once, use **Reclaim** in the phone app's **Settings → Maintenance** on any client. MeshRouter on that machine goes offline for a few minutes, and running agents stop. Databases from older versions never shrink on their own until you do this once.

For manually started servers (or CLI use), stop any hand-started server and run:

```sh
node apps/server/dist/bin.mjs doctor          # interactive repair
node apps/server/dist/bin.mjs doctor --dry-run
node apps/server/dist/bin.mjs doctor --fix    # recommended repairs, without questions
```

- Needs free disk space of ~2× active data size (in `TMPDIR`/`/var/tmp` and beside the database). Large databases can take over an hour.
- `t3 doctor` optionally offers to remove the legacy pre-0.1.0 `state.sqlite` backup only when all active projects and threads exist in the current database (`--fix` never deletes it automatically).
