# Back up and restore your chats

Chats live only on the computer that ran them. Back up each computer on its own.

## Make a backup

```sh
meshrouter backup
```

It is safe to run while the server is running. The last line of a good run says where the backup
is. Exit code `0` means the backup is complete, or there were no chats yet. Any other code means
there is no new backup, so do not go on to change anything. Only one backup runs at a time.

| Option       | What it does                                                             |
| ------------ | ------------------------------------------------------------------------ |
| `--out`      | Folder to keep backups in. Without it, `backups` in your data directory. |
| `--keep`     | How many backups to keep, counting the new one. The default is 5.        |
| `--base-dir` | Your data directory, if you start the server with one.                   |

The default folder is on the same disk as your chats. To survive a broken disk, use `--out` with
another disk, or copy backups somewhere else.

On Mac and Linux, the backup folder and every folder above it must be changeable only by you (or
the system), and so must the folder you restore into. Otherwise the command stops and names the
folder.

Known limit: extra access lists (ACLs) on those parent folders are not checked.

If the backup folder can't be synced to disk, the command fails and keeps every older backup.

Older backups beyond `--keep` are deleted. Only backups this command made for this computer are
ever deleted.

## What is in a backup

- The chat database.
- Attachments that a chat still refers to.
- Your keyboard shortcuts and themes.
- Claude's and Codex's own chat files, from every account, and Pi's from API accounts. These let a
  chat continue, not only be read. This includes chats you had with Claude Code or Codex outside
  this app. Chat files of your own Pi are not included.

Each backup is a full copy, so five backups take five times the space.

Links to files are not followed, so a sign-in file cannot slip in through one. The command names
what it left out. A chat folder that is a link to somewhere outside your account folders stops the
backup.

## What is left out

Sign-in files, API keys, tokens and server secrets are never copied. Sign-in records and webhook
secrets inside the database are removed from the copy, and so are the webhook requests that
workflows and scheduled tasks saved: headers, query and body. Text copied from a request into a
chat or a workflow's result is part of that chat or result, and stays. Settings, project folders, worktrees and
checkpoints are not in a backup either.

A backup still holds everything written in your chats, including any password you typed or a tool
printed. Keep it private. On Mac and Linux only your user can read it. On Windows a backup, and a
restored folder, get the permissions of the folder they are in. Put them in a folder that only you
can read, such as one inside your user folder.

## Check a backup

```sh
meshrouter restore path/to/meshrouter-backup-20260101T000000000Z --check
```

This compares every file with the list made at the backup, and checks the database. It restores
nothing.

## Restore

Restore into a new or empty folder. Nothing is ever replaced.

```sh
meshrouter restore path/to/meshrouter-backup-20260101T000000000Z --into path/to/new-folder
meshrouter --base-dir path/to/new-folder
```

The backup is checked first. A backup that is incomplete, changed, or made by a newer version is
refused. Update the app on this computer before restoring a newer backup.

**A restored copy keeps your scheduled tasks and automatic resumes.** If you start it while the original still
runs, both run them, so the work happens twice. Stop the original first, or turn those off in one of them.

Then:

1. Sign in to your providers again, and add your accounts again in **Settings → Providers**.
2. Pair your phone and other devices again. Copy new webhook addresses where you use them.
3. Put your projects back at the same paths as before.
4. To continue old Claude or Codex chats, copy their files into your account folder without
   replacing files. They are in `accounts/claude/<account>` and `accounts/codex/<account>` in the
   restored folder. The account folders are usually `.claude` and `.codex` in your user folder.

   Mac or Linux:

   ```sh
   cp -Rn path/to/new-folder/accounts/claude/claudeAgent/. ~/.claude/
   cp -Rn path/to/new-folder/accounts/codex/codex/. ~/.codex/
   ```

   Windows:

   ```bat
   robocopy "path\to\new-folder\accounts\claude\claudeAgent" "%USERPROFILE%\.claude" /E /XC /XN /XO
   robocopy "path\to\new-folder\accounts\codex\codex" "%USERPROFILE%\.codex" /E /XC /XN /XO
   ```

## On a computer set up with `meshrouter.sh` or `meshrouter.ps1`

These commands back up by themselves before `install`, `update` and `undo` change the version. On
these computers `meshrouter` is not a command. Use the installed program instead, with its data folder. An older
install keeps the folder it has: `status` shows it, so use that name where these commands say `data`.

Mac:

```sh
cd ~/Library/Application\ Support/MeshRouter/runner
./MeshRouter app/dist/bin.mjs backup --base-dir "$PWD/data"
```

To put a backup back, stop the server and move the whole data folder aside. Never copy single
database files over each other: that can lose chats without an error.

```sh
launchctl bootout "gui/$(id -u)/com.example.meshrouter.server"
mv data data.before-restore
./MeshRouter app/dist/bin.mjs restore data.before-restore/backups/BACKUP --into "$PWD/data"
```

**Do not delete `data.before-restore`.** It holds your older backups, and folders that no backup has: `worktrees`, and
`projects`, `scratch` and `workflows` made in the app. Copy them back:

```sh
for d in worktrees projects scratch workflows; do
  [ ! -d "data.before-restore/$d" ] || cp -Rn "data.before-restore/$d" data/
done
```

**Restoring so that you can `undo` a version that changed the database?** Stop here. Do not run `install`, `status`
or `renew`: each opens the database with the newer program and upgrades it again. Run `meshrouter.sh undo` straight
away, check that the old version answers, then run `renew` and sign in to your accounts.

Otherwise, run `meshrouter.sh install` to start the server, `meshrouter.sh renew` to let the site in
again, and sign in to your accounts.

To undo the restore, stop the server again, move `data` away, name `data.before-restore` back to `data`
and run `meshrouter.sh install`. The gate token from before works again if you did not `renew`.

Windows, in an administrator PowerShell (not tried on a real PC yet):

```powershell
$server = Get-Content C:\meshrouter\bin\server-path.txt
Disable-ScheduledTask 'MeshRouter Server'; Stop-ScheduledTask 'MeshRouter Server'
Get-Process node | Where-Object Path -eq 'C:\meshrouter\node\node.exe' | Stop-Process -Force
Rename-Item C:\meshrouter\data data.before-restore
C:\meshrouter\node\node.exe $server restore C:\meshrouter\data.before-restore\backups\BACKUP --into C:\meshrouter\data
```

**Do not delete `data.before-restore`.** It holds your older backups, and folders that no backup has: `worktrees`, and
`projects`, `scratch` and `workflows` made in the app. Copy them back:

```powershell
foreach ($d in 'worktrees', 'projects', 'scratch', 'workflows') {
  if (Test-Path "C:\meshrouter\data.before-restore\$d") {
    robocopy "C:\meshrouter\data.before-restore\$d" "C:\meshrouter\data\$d" /E /XC /XN /XO
  }
}
```

**Restoring so that you can `undo` a version that changed the database?** Stop here. Do not run `install`, `status`
or `renew`: each opens the database with the newer program and upgrades it again. Run `meshrouter.ps1 undo` straight
away, check that the old version answers, then run `renew` and sign in to your accounts.

Otherwise, run `meshrouter.ps1 install` and `meshrouter.ps1 renew`, and sign in to your accounts.
