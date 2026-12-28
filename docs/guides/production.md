# Put a new version live

This is the list for every release of MeshRouter: check, back up, deploy, test, watch, and undo if needed.
A release covers **the site** (the sign-in gate and the web app) and **the server on each computer**.

**Version 1.0 is not ready.** On 26 December 2026 the blocking items below were still open (except PR 49,
which added checks on `main`), and undo had not been practised.

The owner approves each release and is the one who deploys. Agents prepare the pull request and stop there.

## What blocks version 1.0

This split is a proposal. The owner can move any line.

| Issue | Why it blocks |
|---|---|
| [#36 Decide who can use it](https://github.com/yuvanshankar30/Mesh-Router/issues/36) | It decides if [#9] blocks too |
| [#8 Checks on every pull request](https://github.com/yuvanshankar30/Mesh-Router/issues/8) | Checks run on GitHub for every pull request and every push to `main`; `./checks.sh` runs the same locally, plus the Apple parts, which need a Mac |
| [#37 Protect the main branch](https://github.com/yuvanshankar30/Mesh-Router/issues/37) | Without it, a failing check doesn't stop a merge |
| [#10 Hosting details in settings](https://github.com/yuvanshankar30/Mesh-Router/issues/10) | This repo has placeholders, so the live site can't be built from it |
| [#43 One copy of the code](https://github.com/yuvanshankar30/Mesh-Router/issues/43) | The live site is built from another repo, so a version here would not be what is live |
| [#12 Test copy of the site](https://github.com/yuvanshankar30/Mesh-Router/issues/12) | Undo has to be practised somewhere that isn't live |
| [#13 One-step install and update](https://github.com/yuvanshankar30/Mesh-Router/issues/13) | The Mac installer deletes the old server, so a computer can't go back |
| [#31 Back up and restore chats](https://github.com/yuvanshankar30/Mesh-Router/issues/31) | Some updates can only be undone from a backup |
| [#14 Keep AI sign-ins working](https://github.com/yuvanshankar30/Mesh-Router/issues/14) | Copied Claude sign-ins stop after about 8 hours |
| [#15 Security review](https://github.com/yuvanshankar30/Mesh-Router/issues/15) | Serious problems must be fixed before a release |
| [#26 Risky actions wait for a person](https://github.com/yuvanshankar30/Mesh-Router/issues/26) | A message from an agent must never work as permission |
| [#29 No contact with T3 Code's services](https://github.com/yuvanshankar30/Mesh-Router/issues/29) | An update must never replace MeshRouter with T3 Code |
| [#11 Replace the T3 Code branding](https://github.com/yuvanshankar30/Mesh-Router/issues/11) | Its trademark policy doesn't allow a fork to use it |
| [#16 Get told when something breaks](https://github.com/yuvanshankar30/Mesh-Router/issues/16) | Otherwise nobody knows that it needs an undo |

[#9 More than one person](https://github.com/yuvanshankar30/Mesh-Router/issues/9) blocks only if the answer to
[#36] is more people than the emails on today's fixed list. All of them reach the same computers.

To see which blocking issues are open now:

```bash
for n in 36 8 37 10 43 12 13 31 14 15 26 29 11 16; do gh issue view $n --repo yuvanshankar30/Mesh-Router --json number,state,title --jq '"\(.state) #\(.number) \(.title)"'; done
```

### What doesn't block it

| Issues | Why not |
|---|---|
| [#4], [#5], [#7], [#39], [#40], [#41] (iPhone and Watch) | Built from source for Apple devices, separate from the site release |
| [#17], [#18], [#19], [#20], [#21], [#22], [#23], [#24], [#25], [#27], [#28] (jobs with several agents) | Improvements. The release notes must not promise them before they are merged |
| [#30] (project rules), [#32] (speed), [#34] (T3 Code updates) | Useful, but 1.0 can go out without them |
| [#33] (guide on Windows and Linux) | The release notes say it isn't tested |

### Not planned

Version 1.0 does not wait for these. The owner plans no App Store release, no paid Apple account and no
Android app (Apple devices only).

| Issues | Why not planned |
|---|---|
| [#6] (App Store listing) | Nothing goes on the App Store |
| [#3] (TestFlight), [#38] (APNs phone alerts), [#44] (signed Mac release) | Need a paid Apple Developer account |
| [#45] (Android app) | Apple devices only |

## Version numbers

There is one number, such as `1.4.2`, for the site, the servers and the apps. An app takes the number of the
release it is built from, so an app can be older than the site.

| Part | Raise it when |
|---|---|
| `1`.4.2 | People must do something by hand, or something they use is removed |
| 1.`4`.2 | There is something new, or the chat database changes |
| 1.4.`2` | Only fixes. The database never changes here, so undo never needs a backup |

Until 1.0 the numbers differ across the seven files: `0.1.18` (T3 Code's number) in
`apps/server/package.json`, `apps/web/package.json` and `packages/contracts/package.json`; `0.1.0` in
`apps/ai/gate/package.json`, `apps/mobile/app.config.ts` and `apps/watch/MeshRouterWatch.xcodeproj/project.pbxproj`;
and `1.0` in `apps/mac/build.sh`. `apps/mobile/package.json` keeps `0.0.0` because Expo reads `app.config.ts`.

This shows the number in every file that has one, and fails if they differ:

```bash
node apps/ai/ops/set-version.mjs
```

This changes all of them:

```bash
node apps/ai/ops/set-version.mjs 1.0.0
```

Each release has notes in `docs/releases/<version>.md`. The first is a [draft](../releases/1.0.0.md). Copy its
headings for the next one. List only what is merged, in words a user knows, and always fill in "Database
change" and "Going back".

## 1. Check

An agent can do this part.

- [ ] Every blocking issue is closed.
- [ ] The checks pass on GitHub for the exact commit that will be released ([#8]); `./checks.sh all` runs the same on your computer, plus the Apple parts, which need a Mac.
- [ ] A pull request called "Release 1.0.0" sets the number and finishes the release notes.
- [ ] You know if the chat database changes. It does if this prints anything. `OLD` is the version that is live,
  and `NEW` is the release commit:

  ```bash
  git diff --stat OLD NEW -- apps/ai/meshrouter/apps/server/src/persistence/Migrations.ts apps/ai/meshrouter/apps/server/src/persistence/Migrations
  ```

  For 1.0 the live version is in the private repo, so this can't compare them. The owner compares the full
  list of migration numbers and file names in that `Migrations` folder in both repos, not just the highest
  number (`186` here today). If the same number has a different name, startup refuses the database
  (`apps/ai/meshrouter/apps/server/src/persistence/Migrations.ts` checks both). Test starting the release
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
  - from now on, the name of every site secret you replace, such as `T3_TOKEN_MAC`. Never write down the value.
- [ ] Back up the chats on **each** computer, and check that the backup is there: see
  [Back up and restore chats](../../apps/ai/meshrouter/docs/user/backup-and-restore.md) ([#31]). Don't copy the data folder while the server runs: the copy can be broken.
- [ ] Keep backups private. They hold real chats. Never put one in this repo.

For 1.0, "what is live" is the copy built from the private repo. Write down its commit too.

## 3. Deploy

The owner does this part. Choose a time when no agent is working: updating a server stops them.

1. Update the server on each computer ([#13]).
2. Check that each one is online.
3. Deploy the site from the same commit. The steps are in the [gate's README](../../apps/ai/gate/README.md#deploy).

Keep this order. The web app warns when a server is older than itself, but not when it is newer.

## 4. Test

Use a browser first, then each app you have.

- [ ] In a private window, the site shows only the sign-in page.
- [ ] A Google account that isn't on the list is refused.
- [ ] An allowed account gets in, and both computers show as online.
- [ ] Each computer runs the new version. On the computer itself, look for `serverVersion` (the port is `47821` on
  the Mac and `47820` on the PC):

  ```bash
  curl -s http://127.0.0.1:47821/.well-known/t3/environment
  ```

  In PowerShell on the PC, `curl` can be a different command, so use `curl.exe`:

  ```powershell
  curl.exe -s http://127.0.0.1:47820/.well-known/t3/environment
  ```

- [ ] A chat shows no "Version mismatch" warning.
- [ ] On each computer: an old chat opens, a new message gets an answer, and Stop works.
- [ ] Each AI account that should work answers a message.
- [ ] Voice typing works.
- [ ] The iPhone, Watch and Mac apps that people already have still open a chat and get an answer.
- [ ] Signing out closes the chats in every open tab.

If one fails, [undo](#6-undo) first and look for the cause after.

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

Use the undo command from [#13]. It isn't merged yet, so today a computer can't go back in one step.

**If the release changed the chat database, that is not enough.** An older server won't start on a database
that a newer one has changed. Stop the server, restore the backup from step 2 ([#31]), then undo. Messages
written after the backup are lost, so save anything important first. When most things work, a fix with a new
number is often better than an undo.

## Practise undo

**Not practised yet.** It needs the test site ([#12]), the undo command ([#13]), the backup command ([#31]), and
the owner's yes to deploy to the test site. Use only the test site, a test computer and made-up chats. Check the
Worker's name before each command: it must be the test one.

**The site**

1. Deploy `main` to the test site. Sign in and send a message in a chat called "Undo test".
2. Write down the version id. `TEST_WORKER` is the test Worker's name:

   ```bash
   pnpm exec wrangler deployments list --name TEST_WORKER
   ```

3. On a practice branch, change the heading in `apps/ai/gate/src/signin/index.html` to "Undo practice". Deploy
   that to the test site. A private window must show the new heading.
4. Start a timer and go back. If [#12] has its own command for this, use that one:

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
3. Stop the server, restore the backup and undo again. Everything from before the backup must be there. The last
   message is gone, and that is expected.

Never merge the practice branch. Then fill this in, and fix any step above that was wrong:

| | Date | Who | From, to | Minutes | What went wrong |
|---|---|---|---|---|---|
| Site | | | | | |
| Computer | | | | | |
| Computer, database changed | | | | | |

[#3]: https://github.com/yuvanshankar30/Mesh-Router/issues/3
[#4]: https://github.com/yuvanshankar30/Mesh-Router/issues/4
[#5]: https://github.com/yuvanshankar30/Mesh-Router/issues/5
[#6]: https://github.com/yuvanshankar30/Mesh-Router/issues/6
[#7]: https://github.com/yuvanshankar30/Mesh-Router/issues/7
[#8]: https://github.com/yuvanshankar30/Mesh-Router/issues/8
[#9]: https://github.com/yuvanshankar30/Mesh-Router/issues/9
[#12]: https://github.com/yuvanshankar30/Mesh-Router/issues/12
[#13]: https://github.com/yuvanshankar30/Mesh-Router/issues/13
[#16]: https://github.com/yuvanshankar30/Mesh-Router/issues/16
[#17]: https://github.com/yuvanshankar30/Mesh-Router/issues/17
[#18]: https://github.com/yuvanshankar30/Mesh-Router/issues/18
[#19]: https://github.com/yuvanshankar30/Mesh-Router/issues/19
[#20]: https://github.com/yuvanshankar30/Mesh-Router/issues/20
[#21]: https://github.com/yuvanshankar30/Mesh-Router/issues/21
[#22]: https://github.com/yuvanshankar30/Mesh-Router/issues/22
[#23]: https://github.com/yuvanshankar30/Mesh-Router/issues/23
[#24]: https://github.com/yuvanshankar30/Mesh-Router/issues/24
[#25]: https://github.com/yuvanshankar30/Mesh-Router/issues/25
[#27]: https://github.com/yuvanshankar30/Mesh-Router/issues/27
[#28]: https://github.com/yuvanshankar30/Mesh-Router/issues/28
[#30]: https://github.com/yuvanshankar30/Mesh-Router/issues/30
[#31]: https://github.com/yuvanshankar30/Mesh-Router/issues/31
[#32]: https://github.com/yuvanshankar30/Mesh-Router/issues/32
[#33]: https://github.com/yuvanshankar30/Mesh-Router/issues/33
[#34]: https://github.com/yuvanshankar30/Mesh-Router/issues/34
[#36]: https://github.com/yuvanshankar30/Mesh-Router/issues/36
[#38]: https://github.com/yuvanshankar30/Mesh-Router/issues/38
[#39]: https://github.com/yuvanshankar30/Mesh-Router/issues/39
[#40]: https://github.com/yuvanshankar30/Mesh-Router/issues/40
[#41]: https://github.com/yuvanshankar30/Mesh-Router/issues/41
[#44]: https://github.com/yuvanshankar30/Mesh-Router/issues/44
[#45]: https://github.com/yuvanshankar30/Mesh-Router/issues/45
