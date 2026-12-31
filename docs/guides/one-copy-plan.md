# One copy of the code: what is left

For a live site that is still built from an older, private copy of this code. This page calls that **the old copy**.
The goal is to build the site and both computers from this repo only
([issue 43](https://github.com/yuvanshankar30/Mesh-Router/issues/43)).

## Done in this repo

- Real settings live in one ignored file, `apps/ai/settings.json`, on your own computers
  ([hosting settings](../../apps/ai/gate/README.md#hosting-settings)).
- A [test site](../../apps/ai/gate/README.md#separate-test-site-and-rollback) with its own settings file.
- [One command](../../apps/ai/ops/README.md#install-and-update) to install, update and undo on a Mac or Windows PC.
- [Backup and restore](../../apps/ai/meshrouter/docs/user/backup-and-restore.md) of chats.
- A [release list](production.md) for checking, deploying and undoing.

## Left to do

**None of this has been done or practised yet.** The owner does every step that touches a live account, computer or
key. This repo is public: never paste live names, emails, settings or a list of differences into it.

### 1. Compare the two copies

Stop new work in the old copy. `407fc091` is the commit that put the app in this repo, so later work does not get in
the way. This changes neither repo. One command does the comparison, and prints counts and file names only, with
the database migrations apart:

```bash
node apps/ai/ops/compare-copies.mjs /path/to/old-copy/the-folder-with-gate-meshrouter-and-ops
```

By hand, it is:

```bash
OLD=/path/to/old-copy/the-folder-with-gate-meshrouter-and-ops
NEW=/path/to/Mesh-Router
WORK=$(mktemp -d) && mkdir "$WORK/copy" "$WORK/old"
git -C "$OLD" status --short -- .    # must print nothing
git -C "$OLD" archive HEAD . | tar -x -C "$WORK/old"
git -C "$NEW" archive 407fc091:apps/ai | tar -x -C "$WORK/copy"
cd "$WORK" && git diff --no-index --no-renames --name-status copy old
```

Move over any fix that only the old copy has, in a normal pull request with example values. Keep personal scripts
private. Replace any key or password that was saved in Git. Delete `$WORK` afterwards.

Also check:

- [ ] The old copy is what is really live, on the site and on each computer.
- [ ] The chat database: every file in the old copy's `apps/server/src/persistence/Migrations` is here too, with the
      same number and name.
- [ ] The database rules of the saved chat list. They are not in this repo, and another site may share them. Save a
      copy before any change.
- [ ] Nothing deploys the old copy by itself (GitHub Actions, Cloudflare Builds, scheduled jobs).

### 2. Fill in the settings

Copy `apps/ai/settings.example.json` to `apps/ai/settings.json` and fill it in **with the live values**: Worker name,
site address, computer ids, VPC service ids, Firebase project, allowed emails and app id. A different Worker name
makes a new, empty site. A different computer id breaks tokens, links and saved records. Then:

```bash
cd apps/ai/gate && pnpm install --frozen-lockfile && pnpm settings check
```

### 3. Practise on the test site

Make `apps/ai/settings.test.json` as the
[gate guide](../../apps/ai/gate/README.md#separate-test-site-and-rollback) says, and use made-up chats and test
computers only. Deploy it with `pnpm release:test`. **`pnpm release` always deploys the live site.**

When you install a test computer's server, set `MESHROUTER_SETTINGS` to the full path of the test file. Do not run
`renew` there: it uses the live gate's configuration. The gate guide shows how to save a test token.

Practise the order of the live switch: computers first, then the site. Check that the old site works with a new
server. Then go back: the site first, then the computers. Try this on a Mac and on a Windows PC.

### 4. Switch the live site

Follow [Put a new version live](production.md): computers first, then the site. Before the first computer:

- Put `apps/ai/settings.json` in the copy of this repo on that computer, **before** its server is built.
- Leave the old server's folder alone. On Windows, check that the first line of the installer names the folder that
  has your chats. If it doesn't, press Ctrl+C and add `-Root` with the right one.
- A service set up by older scripts stops the install. Run it again with `--replace` (Windows: `-Replace`).
- Do one computer, check it, and wait a day before the other.

### 5. Rebuild the apps

After a few good days, build the iPhone, Watch and Mac apps from this repo with the same `appBundleId`, so that they
replace the old ones. See [iPhone and Apple Watch](install-iphone.md) and
[MeshRouter for Mac](../../apps/ai/meshrouter/apps/mac/README.md).

### 6. Retire the old copy

After two good weeks: tag its last MeshRouter commit, move the private files to a private place with a backup,
replace its MeshRouter folder with a note that points here, and remove access keys that only the old deploy used.
