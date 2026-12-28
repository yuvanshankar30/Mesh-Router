# Plan: build the live site from this repo

Today the live site is built from a separate private repo. This repo is a copy of it with example settings. This
plan makes this repo the only copy of the code ([issue 43](https://github.com/yuvanshankar30/Mesh-Router/issues/43)).

**This is a plan. No step has been done or practised yet.** It was written on 26 December 2026 from the code on
GitHub and unfinished work for the issues below. The author could not see the private repo, the live site or either
computer. Where it says "live", check it first.

The owner does every step that touches a live account, computer or key. A teammate prepares the code and the test site.

This repo is public, so this page doesn't write out the live names. Fill in these yourself:

| Here | Means |
|---|---|
| `WORKER` | The live Worker's name in Cloudflare |
| `VERSION_ID` | The live version from before the switch |
| `COMMIT` | The commit of this repo that goes live |

## What must be ready first

| Needed | Why |
|---|---|
| The private repo's own pull request for saved session records | Those records need it. The owner checks that it is merged before comparing |
| [#8](https://github.com/yuvanshankar30/Mesh-Router/issues/8) checks (done here) | PR 49 merged checks on `main`, including `apps/ai/gate/pnpm-lock.yaml`. Checks run on GitHub for every pull request and every push to `main`; `./checks.sh` runs the same on your computer, plus the Apple parts, which need a Mac |
| [#10](https://github.com/yuvanshankar30/Mesh-Router/issues/10) hosting settings | Real settings stay outside the repo |
| [#12](https://github.com/yuvanshankar30/Mesh-Router/issues/12) test site | The place to practise |
| [#13](https://github.com/yuvanshankar30/Mesh-Router/issues/13) install, update and undo | Changes a computer's server and goes back |
| [#31](https://github.com/yuvanshankar30/Mesh-Router/issues/31) backups | Going back may need the chats from before the update (step 6) |

None of the work on #10, #12, #13 and #31 was merged when this page was last checked. Commands
marked **(draft)** come from the unfinished work on #10 and #13, so check them again. There was nothing to read yet for
#12 and #31, so this page names no commands for them.

### What pull request 46 changed

[Pull request 46](https://github.com/yuvanshankar30/Mesh-Router/pull/46) was merged on 26 December 2026. It replaced the
real names in this repo with examples. A live site or computer set up before that still has the old names, so these need
care:

| Changed in this repo | What goes wrong on a live computer or site | What to do |
|---|---|---|
| The PC's id is now `pc` | The site looks for another key and link name, and saved session records keep the old id | Keep the live ids in the settings file (#10). Don't rename them during the switch |
| The Mac's background services are now called `com.example.meshrouter...` | The old services keep running next to the new ones. The old server still answers on the port, so the installer says that all is well | Stop the old ones first (step 6) |
| The PC's folder is now `C:\meshrouter` | An install in a new folder starts with no chats | Check the folder that the installer prints (step 6) |
| The site address built into the servers is an example | Signing in to a tool that an agent uses can send you to the example address | Build each server with the live settings file (step 6) |
| The app ids are examples | A second app appears beside the old one | Set the id that today's app has (step 7) |
| The scripts that send accounts and skills or sign in are gone | Retiring the private copy would lose them | Keep them somewhere private (decision 4) |

The drafts for #10 and #13 were written before that and change many of the same files. They must be redone on top of it
first, so names in their commands can still change.

## Four decisions for the owner

1. **Where do the database rules live?** See step 3. Suggested: with whatever else uses that Firebase project.
2. **Which version goes first?** Suggested: the smallest one, with only the private changes and the items above.
   If something breaks, there is less to search.
3. **How long do we keep the old copy ready?** Suggested: two weeks after step 7, with every app rebuilt.
4. **Where do the private pieces live afterwards?** Those are the settings file, the personal scripts and maybe the
   rules. Suggested: a small private folder with a backup. It must not hold a second copy of the app.

## 1. Compare the two copies (owner)

First stop new work in the private copy. Then list what differs. `a5af8b3` is the commit that put the app in this
repo, so later work here doesn't get in the way. Nothing here changes either repo.

That commit is older than pull request 46, so it can still hold live names. Where both copies have the same one, the
list below doesn't show it. Take the values for step 2 from the private copy and the live site, not from this list.

`meshrouter/SNAPSHOT.md` says that the app part came from a local T3 Code fork and included edits that were not
committed. If the live app is still built from that fork, and not from a folder in the private repo, compare it too.

```bash
OLD=/path/to/private-repo/the-folder-with-gate-meshrouter-and-ops
NEW=/path/to/Mesh-Router
```

```bash
git -C "$OLD" status --short -- .                     # must print nothing
git -C "$OLD" log -1 --format='%H %cI' -- .           # write this down
WORK=$(mktemp -d) && mkdir "$WORK/copy" "$WORK/old"
git -C "$OLD" archive HEAD . | tar -x -C "$WORK/old"
git -C "$NEW" archive a5af8b3:apps/ai | tar -x -C "$WORK/copy"
cd "$WORK" && git diff --no-index --no-renames --name-status copy old
```

`M` is different, `A` is only in the private copy, `D` is only in this repo. See one file with
`git diff --no-index copy/FILE old/FILE`. **Don't paste the output into an issue, pull request or public chat:** it
can hold real settings. Delete `$WORK` afterwards.

Put each difference in one group:

| Group | What to do |
|---|---|
| A real setting where this repo has an example | Goes in the settings file (step 2), never in this repo |
| Left out of this repo on purpose (`SNAPSHOT.md` and `apps/ai/README.md` list some) | Write down why. Nothing else |
| A fix or feature that this repo doesn't have | Move it over, as below |
| A personal script | Keep it private (decision 4) |
| A key or password in a file | Don't copy it. Replace that key, because it was saved in Git |

Also compare these, which the file list can't show:

- [ ] **Is the private repo what is really live?** Compare the commit's date with the live version's:
      `wrangler deployments list --name WORKER`.
- [ ] **The Worker.** Its name, address, compatibility date and flags, and its Durable Object `migrations` list.
      This repo has `2026-12-01`, `no_websocket_standard_binary_type` and one migration, `v1`.
- [ ] **The names of its secrets.** `wrangler secret list --name WORKER` shows names only. Expect `GROQ_API_KEY`
      and one `T3_TOKEN_...` for each computer, ending in its id.
- [ ] **Each computer's server.** Which commit was it built from? Does the folder it was built in have edits of its own?
- [ ] **The chat database's version.** Compare the file names in
      `meshrouter/apps/server/src/persistence/Migrations`. This repo must have every one the private copy has, with
      the same number and name. If not, the new server can refuse to start. The highest here is `186`.
- [ ] **The names of the computers' background services,** and the folder that holds each one's chats.
- [ ] **The installed apps.** The phone, Watch and Mac app ids, and the commit each was built from.
- [ ] **Anything that deploys by itself** from the private repo: GitHub Actions, Cloudflare Builds, scheduled jobs.
- [ ] **What else is in the private repo.** Other sites there are not part of this plan and must keep working.

To move changes over, start from the same old commit so that Git can merge them with newer work here:

```bash
cd "$NEW" && git fetch origin && git switch -c private-changes a5af8b3
```

Copy only the wanted files from `$WORK/old` into `apps/ai`. Never copy `gate/src/config.ts` or `gate/wrangler.jsonc`
whole. Then read every line before you commit, because pushed text can't be taken back:

```bash
git add apps/ai && git diff --cached
```

Search that text for your domain, emails, computer names and account names, and replace them with examples. Then:

```bash
git commit && git fetch origin && git merge origin/main
```

If Git reports conflicts with what pull request 46 changed, keep the example names, and leave the deleted scripts out.

Open a pull request as usual. **Going back:** nothing is live yet. Close the pull request.

## 2. Make the real settings file (owner)

Keep it outside every public repo, readable only by you, with a copy in your password manager. #10 also makes Git
ignore `apps/ai/settings.json`, but outside the folder is safer. Copy `apps/ai/settings.example.json` to
`~/.config/meshrouter/live.json` and fill it in. **(draft)**

```bash
export MESHROUTER_SETTINGS="$HOME/.config/meshrouter/live.json"   # needed in every terminal that builds or deploys
cd apps/ai/gate
chmod 600 "$MESHROUTER_SETTINGS"
node scripts/settings.mjs                                         # checks it and writes wrangler.jsonc
```

These values must be **the same as the live ones**, or you make a new, empty site instead of a new version:

| Setting | What goes wrong if it changes |
|---|---|
| `workerName` | A new Worker has no keys, no sign-ins and no earlier version to go back to |
| `origin` | The phone, Watch and Mac apps have the address built in |
| `computers[].id` | The id is part of each token's name, the links and the saved session records. **Don't keep the example ids** if the live ones are different |
| `computers[].vpcServiceId` | The site reaches the wrong computer, or none |
| `firebase` | Sign-in fails, or saved records seem to be gone |
| `allowedEmails` | Someone is locked out or let in. Compare with the live list by eye |
| `appBundleId` | The phone gets a second app instead of an update. The Mac app adds `.mac` to it |

Keys are not in this file. They stay in the Worker, and a new version of the same Worker keeps them.

Compare the `wrangler.jsonc` it writes with the private one. Only `build` and `vars` should be different, apart from
comments and order. We tried the draft with made-up values against the example file in this repo: only those two and
the made-up name, address and VPC ids were different.

**Going back:** delete the new file. Nothing is live yet.

## 3. Settle the database rules (owner)

The web app saves a short record of each chat in Firestore. **The rules that protect those records are not in this
repo.** Publishing rules replaces all rules of that database. A comment in this repo's `wrangler.jsonc` says that
other sites use the same Firebase values. If so, publishing only MeshRouter's part could break or open up the others.

1. Copy the live rules from the Firebase console into a file outside the repos. This is your way back.
2. Compare them with the rules file in the private repo. If they differ, find out why before going on.
3. Check that they allow exactly what the app here writes
   (`apps/ai/meshrouter/apps/web/src/gate/savedSessions/logic.ts`):
   - Collection `ai_mesh_sessions`, document name `<computer>_<chat id>`, where the computer is one of the live ids.
   - Nine fields: `sessionId`, `title` (up to 200 characters), `status` (`working`, `waiting`, `ready` or `failed`),
     `computer`, `provider` (50), `accountLabel` (100), `createdAt` (never changes), `updatedAt` and `summary` (280).
   - Read the newest 500, add, change and delete, only for the allowed people.
4. The rules need their own list of allowed people and may have their own list of computers. Changing the settings
   file does not change them, so keep both the same.

**Suggested home:** if other sites use this database, keep one full rules file with those sites and publish only from
there. If only MeshRouter uses it, move the file here with a test, and take the real emails out first.

If nothing differs, publish nothing. **Going back:** publish the saved copy. It can take some minutes to work
everywhere.

## 4. Practise on the test site (teammate prepares, owner makes the keys and approves)

The test site needs its own Worker name, address, Firebase project, allowed list, keys, app id and test computers. It
must not have the live computers' links or keys. Use made-up chats only.

**Practise on both a Mac and a Windows PC,** and not on the live ones. They have different installers and go back in
different ways. If there is no spare PC, write "not practised" in the table. Then the live PC is the first real try, so
switch it last, and only with a backup that you have opened.

**Before every wrangler, `release` or `renew` command, check that the settings file and Worker name are the test
ones.** With the live ones, a practice run changes the live site.

Start from the old code, because the step from old to new is the risky one. The old code has the address, project
and ids written in it, so the owner makes a throwaway copy with the test values and never commits it. If that isn't
possible, start from an older version of this repo, and note that the real step was not practised.

1. Put the old version on the test site and both test computers. Sign in, make a few chats and save the version id.
2. Do step 5 with the test settings. Before step 6, check that the new site works with the old server, because that
   will also happen live. If it doesn't, stop: the live order must change.
3. Do step 6 on each test computer, with the test settings file.
4. Go back in the opposite order: the computers first, then the site. Check that the chats are there.
5. Go forward and back again, this time with the backup on each computer, as if the old server would not start.
6. Go forward again. Fill in the table at the end.

The apps on the test site **(draft)**, with `MESHROUTER_SETTINGS` naming the test settings and their own `appBundleId`:

- **Mac:** `./build.sh` in `apps/ai/meshrouter/apps/mac`. Open it from its `build` folder, and don't replace the live app.
- **iPhone and Watch:** `apps/ai/ops/install-iphone.sh`. It prints the address that the app will use. With another
  app id it doesn't replace the live app. Delete the test app afterwards.

**Don't continue until going back worked for the site and for each kind of computer you could practise on.**

## 5. Switch the site (owner)

Choose a quiet time. Open tabs lose their connection for a moment. The computers aren't touched, so agents there
keep running.

1. Turn off everything in the private repo that deploys MeshRouter by itself. Otherwise a merge there puts the old
   site back.
2. Get a clean copy of the chosen commit, and start each block below in its top folder.
3. Write down the live version id:

   ```bash
   cd apps/ai/gate && pnpm install --frozen-lockfile
   pnpm exec wrangler deployments list --name WORKER
   ```

4. Build the web app and put it in the gate:

   ```bash
   cd apps/ai/meshrouter && pnpm install --frozen-lockfile
   cd apps/web && pnpm exec vp build
   cd ../../../gate && pnpm run assets
   ```

5. Make `wrangler.jsonc` and compare it with the private one again. `migrations` must be the same as the live one. If
   it has a new entry, stop: you could not go back past it. **(draft)**

   ```bash
   cd apps/ai/gate && node scripts/settings.mjs
   ```

6. Deploy. This checks the settings and runs the tests first. **(draft)**

   ```bash
   cd apps/ai/gate && pnpm run release
   ```

- **Always build the web app right before `assets`.** The folder keeps the last build, which can be older than
  the gate. One build works both on the site and on a computer's own server.
- **Deploy by hand in a terminal,** not from a script or an agent. If the Worker name is wrong, wrangler asks in a
  terminal if it may move the domain: answer no. Without a terminal it moves the domain without asking.

Now run the checks below with the apps you already have. Don't rebuild them yet.

The site goes first here because it can go back with one command and holds no chats. A normal release may use
another order.

**Going back:** from `apps/ai/gate`, `pnpm exec wrangler rollback VERSION_ID --name WORKER`. This brings back the old
code, settings and keys. Sign-ins should stay. If a computer already has the new server, take that back first, or
check on the test site that the old site works with it.

Don't renew a key during steps 5 to 7. If one runs out and you must, a rollback would bring the old key back, and
wrangler warns about that. Then answer no, and deploy the site from the private copy the way you do today. That keeps
the new key.

## 6. Switch the computers, one at a time (owner)

The PowerShell lines in this section have not been syntax-checked on Windows. Check them before live use.

Start with the one you use less, so that the other keeps working. Updating stops the agents that are running there.

1. Make a backup (#31) and check that it opens.
2. Put this repo in a new folder, at the same commit as the site. **Leave the old server's folder alone:** on the PC,
   `undo` starts the old server from there. After `git clone`, run this in the new folder:

   ```bash
   git switch -C main COMMIT
   ```

   Don't check the commit out by itself: `update` runs `git pull` and stops if you aren't on a branch.
3. Put a copy of the live settings file on this computer, and name it in the window you use for the next steps
   **(draft)**. The build puts the site's address in the server. On the Mac:

   ```bash
   export MESHROUTER_SETTINGS="$HOME/.config/meshrouter/live.json"
   ```

   On Windows, in PowerShell as administrator:

   ```powershell
   $env:MESHROUTER_SETTINGS = "$HOME\.config\meshrouter\live.json"
   ```

4. **Mac:** pull request 46 changed the names of the background services, so stop the old ones and keep their files.
   This lists them, without the open Mac app:

   ```bash
   launchctl list | awk '{ print $3 }' | grep -i meshrouter | grep -v '^application\.'
   ```

   For each name:

   ```bash
   launchctl bootout "gui/$(id -u)/NAME"
   ```

   ```bash
   mkdir -p ~/MeshRouter-old-services && mv ~/Library/LaunchAgents/NAME.plist ~/MeshRouter-old-services/
   ```

5. Run the installer. **(draft)** Mac: `apps/ai/ops/mac/meshrouter.sh install`. Windows, in the same PowerShell:
   `powershell -ExecutionPolicy Bypass -File apps\ai\ops\windows\meshrouter.ps1 install`.
   On Windows its first line is the folder it uses. If that isn't the folder with your chats, press Ctrl+C and add
   `-Root` with the right one.
6. Run it again with `status` in place of `install`. The version must be the new one, not `unknown version`.
7. Do the checks below. Wait a day before you do the other computer.

The tunnel, its token, the gate's token, the AI sign-ins and the chats stay where they are. Don't make new ones.
From now on, run `update` from this new folder, with the settings file named as above. It gets the newest `main`, which
can be newer than the site.

**Before the first `renew` on a computer,** run `node scripts/settings.mjs` in `apps/ai/gate`, and check two things
**(draft)**:

- `wrangler.jsonc` there has the live Worker name. #10 takes that file out of Git. With a wrong name, wrangler makes a
  new Worker and puts the key there.
- The secret name for this computer in `apps/ai/ops/gate-token.mjs` is one of the names that the command printed. The
  draft of #13 has fixed names in that file and doesn't read the settings.

If either is wrong, `renew` can say that it worked while the live site keeps the old key. The computer then goes offline
when that key runs out.

**Going back:** run it with `undo` **(draft)**. It keeps only one earlier version, so don't install another update until
you are sure of this one.

- If this repo's server upgraded the chat database, the old server can't start. `undo` then puts the new one back
  and says so. Go back with the backup, as below.
- If you stopped old Mac services in step 4, `undo` starts the old server under the new name. That is fine for a while.
  To go back fully, run this repo's `uninstall`, which keeps the chats, and install from the private copy the way
  you do today.

### Going back with the backup

**Chats made after the backup are lost**, so copy anything you need first. This is why the computers go one at a time.

1. Stop the server and turn off the daily token reminder (it opens the database with the newer program, so
   it can upgrade the restored copy). **Never replace the database while either has it open.** Ending the
   server isn't enough, because it starts again by itself. If the restore command from #31 stops both and
   checks that, use that instead.

   Mac: run the list command from step 4 above again, because the name has changed. Stop both the `.server`
   agent and the `.token` reminder agent **(draft: `com.example.meshrouter.token`)**:

   ```bash
   launchctl bootout "gui/$(id -u)/SERVER_NAME"
   launchctl bootout "gui/$(id -u)/TOKEN_NAME"
   ```

   Then run this until it prints nothing:

   ```bash
   pgrep -fl 'MeshRouter/runner/app/dist/bin.mjs|gate-token\.mjs'; lsof -nP -iTCP:47821 -sTCP:LISTEN
   ```

   Windows, in PowerShell as administrator. `FOLDER` is the folder that `status` shows. Stop the token
   reminder task **(draft: `MeshRouter Token`)** and the server task:

   ```powershell
   $Root = 'FOLDER'
   Disable-ScheduledTask 'MeshRouter Token' -ErrorAction SilentlyContinue
   Stop-ScheduledTask 'MeshRouter Token' -ErrorAction SilentlyContinue
   Disable-ScheduledTask 'MeshRouter Server'
   Stop-ScheduledTask 'MeshRouter Server'
   function Find-Server {
     Get-CimInstance Win32_Process | Where-Object {
       $_.ExecutablePath -eq "$Root\node\node.exe" -and
         ($_.CommandLine -like '*\dist\bin.mjs" serve*' -or $_.CommandLine -like '*gate-token.mjs*')
     }
   }
   Find-Server | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
   ```

   Then run this until it prints nothing:

   ```powershell
   Find-Server; Get-NetTCPConnection -LocalPort 47820 -State Listen -ErrorAction SilentlyContinue
   ```

2. Restore the backup from step 1 (#31). The database is `statev2.sqlite`. The `-wal` and `-shm` files next to it belong
   to the newer one, so they must be replaced or removed too.
3. Run `undo` again straight away. **Don't run `status` or `renew`, or turn the server or token reminder back
   on, before that.** Each one opens the database with the new version, which upgrades the restored copy again.
4. Run `status`. It must show the old version, or `unknown version` for one from the private copy. After the
   old server passes its checks, turn the token reminder back on (and `MeshRouter Server` if `status` says it
   is disabled):
   - Mac: `launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/TOKEN_NAME.plist"`
   - Windows: `Enable-ScheduledTask 'MeshRouter Token'` (and `Enable-ScheduledTask 'MeshRouter Server'` if needed)

## 7. Rebuild the phone, Watch and Mac apps (owner)

The old apps keep working if the address and the gate's paths stay the same, so there is no hurry. Do this
after a few good days. Keep the same app ids, so that the new app replaces the old one.

| App | How **(draft)** | Going back |
|---|---|---|
| iPhone and Watch | `apps/ai/ops/install-iphone.sh` (local build for Apple devices; no App Store or paid Apple account is planned). The Watch app is inside the iPhone app. Check the address it prints | Build and install it from the private copy, the way you do today |
| Mac | `./build.sh` in `apps/ai/meshrouter/apps/mac` (local build; no paid Apple account or Developer ID signing is planned), then replace the app. Zip the old one first | Quit it and put the zipped one back |

Build them with the live settings file named, as in step 2. Compare its `appBundleId` with today's app first.

You may have to sign in again, and the Mac may ask for the microphone again. With a free Apple ID the iPhone app
stops after 7 days, so an old build is no backup: keep the private copy able to build until step 8.

## 8. Retire the old copy (owner)

After the waiting time, with every check still good:

1. Move the private pieces to their new home (decision 4), and run one of the personal scripts from there.
2. Mark the private repo's last MeshRouter commit with a tag, so that it can still be built.
3. Replace its MeshRouter folder with a note that points here. Leave its other sites, and the database rules if they
   live there, alone.
4. Remove access keys that only the old deploy used.
5. Update what `apps/ai/README.md` and `apps/ai/gate/README.md` say about the hosted copy and who deploys it.

`apps/ai/gate/README.md` also names a script on the owner's Mac that restores the page from before MeshRouter. Check if it
needs the private folder before you remove anything.

**Going back:** use the tag. After this step, the normal way back is an earlier version of this repo.

## Checks after every live step

- [ ] An allowed account can sign in. Another account is refused.
- [ ] Both computers are online. An old chat opens on each, and a new message gets an answer.
- [ ] Voice typing works.
- [ ] The iPhone, the Watch and the Mac app can each open a chat and send a message.
- [ ] A new chat's saved record still shows in the web app when its computer is off.
- [ ] Signing out closes the open chat.

If one fails, go back first and look for the reason afterwards.

## Practice record

Fill this in with real results only.

| What | Test site | Live |
|---|---|---|
| Old version to this repo: site | not done | not done |
| New site with the old server | not done | not done |
| Going back: site | not done | not done |
| Old version to this repo: Mac | not done | not done |
| Old version to this repo: Windows PC | not done | not done |
| Going back: Mac, with `undo` | not done | not done |
| Going back: Windows PC, with `undo` | not done | not done |
| Going back: Mac, with the backup | not done | don't practise on real chats |
| Going back: Windows PC, with the backup | not done | don't practise on real chats |
| Database rules: publish, then put back | not done | only if they must change |
| iPhone, Watch and Mac apps | not done | not done |

Issue 43 is done when the live site comes from this repo, step 8 is finished and going back has a real result here.
