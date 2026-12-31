# Put a new version live

This is the list for every release of MeshRouter: check, back up, deploy, test, watch, and undo if needed.
A release covers **the site** (the sign-in gate and the web app) and **the server on each computer**.

No version has been released yet, and undo has not been practised. The open work is in the
[issues](https://github.com/yuvanshankar30/Mesh-Router/issues).

The owner approves each release and is the one who deploys. Agents prepare the pull request and stop there.

## What blocks the release

| Item | Issue | Blocks 1.0.0? | Who does it |
|---|---|---|---|
| Security review recorded | [#15] | Yes | Reviewers did it ([security-review.md](../security-review.md)); the owner records it |
| Undo practised once on a test copy | [#35] | Yes | The owner |
| Live site built from this repo | [#43] | Yes | The owner |
| Real-device tries | [#4], [#5] | No | The owner, on the devices |
| Test copy | [#12] | No | The owner |
| Test 10 on the test copy | [#9] | No | The owner and a second person |
| Protect main | [#37] | No | The owner, in GitHub settings |
| Native reader | [#7] | No | Not assigned |
| One real message on Windows and Linux | [#33] | No | Anyone with those computers, or the owner |
| Through a real tunnel | [#32] | No | The owner |

The test copy and test 10 are not needed for 1.0.0, but both must be done before a second person uses the site.

## Report a security problem

MeshRouter has no private address yet. Open an
[issue](https://github.com/yuvanshankar30/Mesh-Router/issues) that says you found a security problem, without the
details. What counts as one is in the app's [security file](../../apps/ai/meshrouter/SECURITY.md).

## Version numbers

There is one number, such as `1.4.2`, for the site, the servers and the apps. An app takes the number of the
release it is built from, so an app can be older than the site.

| Part | Raise it when |
|---|---|
| `1`.4.2 | People must do something by hand, or something they use is removed |
| 1.`4`.2 | There is something new, or the chat database changes |
| 1.4.`2` | Only fixes. The database never changes here, so undo never needs a backup |

All seven files are at `1.0.0` now: `apps/server/package.json`, `apps/web/package.json` and
`packages/contracts/package.json`; `apps/ai/gate/package.json`, `apps/mobile/app.config.ts` and
`apps/watch/MeshRouterWatch.xcodeproj/project.pbxproj`; and `apps/mac/build.sh`.
`apps/mobile/package.json` keeps `0.0.0` because Expo reads `app.config.ts`.

This shows the number in every file that has one, and fails if they differ:

```bash
node apps/ai/ops/set-version.mjs
```

The same command with a number changes all seven:

```bash
node apps/ai/ops/set-version.mjs 1.0.0
```

Each release has notes in `docs/releases/<version>.md`. The first is a [draft](../releases/1.0.0.md). Copy its
headings for the next one. List only what is merged, in words a user knows, and always fill in "Database
change" and "Going back".

## 1. Check

An agent can do this part.

- [ ] Every issue that must be fixed before this release is closed.
- [ ] The checks pass on GitHub for the exact commit that will be released ([#8]); `./checks.sh all` runs the same on your computer, with the Apple parts if you have a Mac.
- [ ] The **Install and restore** workflow passes for the release commit. It runs by itself only when a change
  touches the install or backup files, so start it by hand if needed.
- [ ] If more than one person uses the site: each computer has the right `owner` in your settings, and test 10 of
  the [design](people-design.md#tests-that-prove-it) has passed on the test copy.
- [ ] A pull request called "Release 1.0.0" sets the number and finishes the release notes.
- [ ] You know if the chat database changes. It does if this prints anything. `OLD` is the version that is live,
  and `NEW` is the release commit:

  ```bash
  git diff --stat OLD NEW -- apps/ai/meshrouter/apps/server/src/persistence/Migrations.ts apps/ai/meshrouter/apps/server/src/persistence/Migrations
  ```

  If the live version was built from another copy of the code, compare the full list of migration numbers and
  file names in that `Migrations` folder, not just the highest number. If the same number has a different
  name, startup refuses the database (`Migrations.ts` checks both). Test starting the release
  build against a restored copy of the live database before switching.
- [ ] `migrations` in `apps/ai/gate/wrangler.jsonc` is the same as in the live version. (That file is made from
  your private `apps/ai/settings.json`; the list is in `apps/ai/gate/scripts/settings.mjs`.) If it isn't, the site
  [can't simply be undone](#the-site).
- [ ] The same commit works on the test site ([#12]), with the whole of [step 4](#4-test).
- [ ] Undo has been practised there: see [Practise undo](#practise-undo).
- [ ] The owner approves and merges the pull request.

## 2. Back up

- [ ] Write down what is live now, so that you can go back to it:
  - the site's version id. From `apps/ai/gate`, with the Worker's name:

    ```bash
    pnpm exec wrangler deployments list --name WORKER
    ```

  - the commit the site was built from, and the commit each computer's server was built from.
  - from now on, the name of every site secret you replace, such as `MESH_TOKEN_MAC`. Never write down the value.
- [ ] Back up the chats on **each** computer, and check that the backup is there: see
  [Back up and restore chats](../../apps/ai/meshrouter/docs/user/backup-and-restore.md) ([#31]). Don't copy the data folder while the server runs: the copy can be broken.
- [ ] Know how long a backup stays. A computer keeps its newest 5, counting the new one, unless you give `--keep`.
  Older ones are deleted, and every `update` and `undo` makes one. Copy any backup you want for longer somewhere else.
- [ ] If your live site still keeps the saved chat list in Firestore, leave that list there until you are sure you
  will not go back. An older site reads it from there.
- [ ] Keep backups private. They hold real chats. Never put one in this repo.

## 3. Deploy

The owner does this part. Choose a time when no agent is working: updating a server stops them.

**Before a computer builds its server, put `apps/ai/settings.json` in its copy of this repo.** The server is built
with your site's address. Without the file, outside tools get links to `meshrouter.example.com`. Adding the file
later does not rebuild a version that is already built.

1. Update the server on each computer with the [`update` command](../../apps/ai/ops/README.md#install-and-update). It backs up the chats first.
2. Check that each one is online.
3. Deploy the site from the same commit. The steps are in the [gate's README](../../apps/ai/gate/README.md#deploy).

Keep this order, on the first switch too: computers first, then the site. The web app warns when a server is older than itself, but not when it is newer.

## 4. Test

Use a browser first, then each app you have.

- [ ] In a private window, the site shows only the sign-in page.
- [ ] A Google account that isn't on the list is refused.
- [ ] An allowed account gets in, and both computers show as online.
- [ ] Each computer runs the new version. On the computer itself, look for `serverVersion` (the port is `47821` on
  a Mac install and `47820` on a Windows install):

  ```bash
  curl -s "http://127.0.0.1:47821$(sed -n 's/^OLD_WELL_KNOWN=//p' apps/ai/ops/old-names.env)environment"
  ```

  In PowerShell on Windows, `curl` can be a different command, so use `curl.exe`:

  ```powershell
  curl.exe -s ("http://127.0.0.1:47820" + ((Get-Content apps/ai/ops/old-names.env) -match '^OLD_WELL_KNOWN=' -replace '^OLD_WELL_KNOWN=') + "environment")
  ```

- [ ] A chat shows no "Version mismatch" warning.
- [ ] On each computer: an old chat opens, a new message gets an answer that appears as it is written, and Stop
  works.
- [ ] With one computer offline, its chats still show in the saved list.
- [ ] If more than one person uses the site: each sees only their own computers and chats.
- [ ] Each AI account that should work answers a message.
- [ ] Voice typing works.
- [ ] The iPhone, Watch and Mac apps that people already have still open a chat and get an answer.
- [ ] Signing out closes the chats in every open tab.

If one fails, [undo](#6-undo) first and look for the cause after.

When all pass, and you will not go back, delete the old saved chat list in Firestore, if you still have it: see
[Saved chat list](web-app.md#saved-chat-list).

When all pass, the owner marks the commit that was deployed and publishes the notes:

```bash
git tag -a v1.0.0 COMMIT -m "MeshRouter 1.0.0"
```

```bash
git push origin v1.0.0
```

```bash
gh release create v1.0.0 --repo yuvanshankar30/Mesh-Router --verify-tag --title "MeshRouter 1.0.0" --notes-file docs/releases/1.0.0.md
```

Never move or reuse a tag. If a release is bad, undo it and make the next number.

## 5. Watch

- [ ] For the first hour, keep the site open and use it.
- [ ] The next day, check again that both computers are online and that a message gets an answer.
- [ ] Alerts are on ([#16]). Until then, run `apps/ai/ops/mac/status.sh` on the Mac and
  `apps/ai/ops/windows/status.ps1` on the PC.

Don't share logs in public. They can hold private details.

## 6. Undo

Undo when people can't sign in, a computer stays offline, chats are missing or don't open, or something
private can be seen. Go back in the opposite order: the site first, then the computers. If only the site is
bad, undo only the site.

### The site

From `apps/ai/gate`, with the version id from [step 2](#2-back-up):

```bash
pnpm exec wrangler rollback VERSION_ID --name WORKER --message "Undo 1.0.0" --durable-objects-code-update-mode immediate
```

Use that last option for every deploy and every undo. Without it, Cloudflare keeps the `Gate` Durable Object on
the code it was running for up to 5 minutes, so the site is half old and half new.

Run it in a terminal, because it asks before it changes anything. Then do [step 4](#4-test) again.

- Everything in that version comes back: the Worker, the web app, the `FIREBASE_*` values, the links to the
  computers, and **the secrets as they were then**.
- The old list of people and their computers comes back too. Someone you removed since then can get in again. Check the old list
  before you go back.
- Sign-in sessions, and settings and rules kept in Firebase, stay as they are now. If the release changed one of
  those, change it back by hand.
- Cloudflare keeps the 100 newest versions, and can delete ones older than 30 days.
- It can't go back past a change to `migrations` in `wrangler.jsonc` (the `Gate` Durable Object). Deploying the
  older code again isn't a safe way around that. Before you deploy such a release, make a way back and try it on
  the test site, or plan to fix it with a new release.

**If a secret was replaced since that version**, the command lists it and asks again. Going on brings the old
value back: with an old token that computer can be offline, and with an old `GROQ_API_KEY` voice typing can stop.

1. Answer no. Deploy the site again from the older commit, with the [gate's README](../../apps/ai/gate/README.md#deploy).
   It is slower, but a deploy keeps the secrets that are live now.
2. If you can't wait, answer yes, and then still do that deploy. After it, put in the current value of each
   replaced secret: `pnpm exec wrangler secret put NAME --name WORKER`.
3. Check that both computers are online and that voice typing works.

Don't change a secret between the undo and that deploy. The newest version is still the bad release, so wrangler
refuses, or could put the bad release back. These steps come from Cloudflare's documentation and wrangler's
code. They have not been tried.

### A computer

Run the [`undo` command](../../apps/ai/ops/README.md#install-and-update) on that computer.

**If the release changed the chat database, that is not enough.** An older server won't start on a database
that a newer one has changed: `undo` then puts the newer version back and says so. To go back anyway,
[put the backup from step 2 back](../../apps/ai/meshrouter/docs/user/backup-and-restore.md#on-a-computer-set-up-with-meshroutersh-or-meshrouterps1),
then undo. **Stop after the restore command. Do not run `install`, `status` or `renew`. Run `undo` straight away.**
Each of those three opens the database with the newer program, which upgrades the restored copy again, and then
`undo` fails. Messages written after the backup are lost, so save anything important first. When most things work, a fix with a new
number is often better than an undo.

## Practise undo

**Not practised yet.** For the first switch from an older private copy, see also
[One copy of the code](one-copy-plan.md). Practice needs a [test site](../../apps/ai/gate/README.md#separate-test-site-and-rollback) ([#12]) and
the owner's yes to deploy to it. Use only the test site, a test computer and made-up chats. Check the
Worker's name before each command: it must be the test one.

**The site**

1. Deploy `main` to the test site. Sign in and send a message in a chat called "Undo test".
2. Write down the version id. `TEST_WORKER` is the test Worker's name:

   ```bash
   pnpm exec wrangler deployments list --name TEST_WORKER
   ```

3. On a practice branch, change the heading in `apps/ai/gate/src/signin/index.html` to "Undo practice". Deploy
   that to the test site. A private window must show the new heading.
4. Start a timer and go back. (`pnpm rollback:test COMMIT` is the other way: it builds an older commit again.)

   ```bash
   pnpm exec wrangler rollback VERSION_ID --name TEST_WORKER --message "Undo practice" --durable-objects-code-update-mode immediate
   ```

5. Reload the private window until the old heading is back, and stop the timer.
6. In the first window, check that you are still signed in, "Undo test" opens, and a new message gets an answer.
7. Deploy the practice branch again and replace the test site's token for the test computer. Follow
   [the steps for a replaced secret](#the-site). The computer must be online at the end.

**A computer**

1. On the test computer, install `main`. Send a message, and make a backup.
2. On the practice branch, make a small change to the server and update the test computer to it. Send another
   message.
3. Undo. Both messages must still be there, and a new one must get an answer.

**A computer, when the database changed**

1. Make a new backup. On the practice branch, add one harmless database change and update the test computer to
   it. Send a message.
2. Undo without the backup. The older server must refuse to start. If it starts, stop and find out why.
3. Stop the server, restore the backup and undo again, with nothing in between. Everything from before the backup must be there. The last
   message is gone, and that is expected.

Never merge the practice branch. Then fill this in, and fix any step above that was wrong:

| | Date | Who | From, to | Minutes | What went wrong |
|---|---|---|---|---|---|
| Site | | | | | |
| Computer | | | | | |
| Computer, database changed | | | | | |

[#4]: https://github.com/yuvanshankar30/Mesh-Router/issues/4
[#5]: https://github.com/yuvanshankar30/Mesh-Router/issues/5
[#7]: https://github.com/yuvanshankar30/Mesh-Router/issues/7
[#8]: https://github.com/yuvanshankar30/Mesh-Router/issues/8
[#9]: https://github.com/yuvanshankar30/Mesh-Router/issues/9
[#12]: https://github.com/yuvanshankar30/Mesh-Router/issues/12
[#15]: https://github.com/yuvanshankar30/Mesh-Router/issues/15
[#16]: https://github.com/yuvanshankar30/Mesh-Router/issues/16
[#31]: https://github.com/yuvanshankar30/Mesh-Router/issues/31
[#32]: https://github.com/yuvanshankar30/Mesh-Router/issues/32
[#33]: https://github.com/yuvanshankar30/Mesh-Router/issues/33
[#35]: https://github.com/yuvanshankar30/Mesh-Router/issues/35
[#37]: https://github.com/yuvanshankar30/Mesh-Router/issues/37
[#43]: https://github.com/yuvanshankar30/Mesh-Router/issues/43
