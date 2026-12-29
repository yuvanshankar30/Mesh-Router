# Bring in updates from the original project

MeshRouter is a copy of [another project](https://github.com/pingdotgg/t3code) with our changes on top. The copy has
no shared Git history with the original project, so a normal `git merge` or GitHub's "Sync fork" can't work. These steps
do the same three-way merge by hand: the original version we copied, the newer one, and ours.

## Which version we have

The closest original commit is
[`cc5d6e613c2d91f64993571bc1a32c112c942278`](https://github.com/pingdotgg/t3code/commit/cc5d6e613c2d91f64993571bc1a32c112c942278)
(2026-12-25 19:05 PST). That is after release v0.1.18, which is 87 commits older.

How we know: we compared the hash of all 8,867 files in our copy with each of the 3,960 commits on the original project's
`main` from 2026-12-15 to 2026-12-26. This commit has the most identical files (8,126), and no other commit ties
with it. In the files we didn't change, our copy has the 14 commits before it and none of the 15 after it.

What can't be proven: the copy was made from a local fork (commit `06b604ad…` in
[`SNAPSHOT.md`](../../apps/ai/meshrouter/SNAPSHOT.md)). The original project's GitHub repo doesn't have that commit, and its uncommitted
edits were never published. So we can't say who made each difference, or repeat the copy. The file count in
`SNAPSHOT.md` doesn't match this repo either (6,962 files there; 8,867 when measured on 2026-12-26, and 8,990
now after later additions), so its hash can't be checked.

## What we changed

| Compared with that commit | Files |
|---|---|
| Identical | 8,126 |
| Changed | 667 |
| Only ours | 74 |
| Left out or removed | 32,750 |

- Of the changed files, 184 only swap the original name for "MeshRouter", and 50 are images or other binary files.
- Most changed files are in `apps/web/src` (202), `apps/mobile/src` (114), `apps/server/src` (114),
  `packages/client-runtime/src` (73) and `packages/shared/src` (39).
- Only ours: `apps/mac`, `apps/watch`, the `gate` folders in web and mobile, and a few helpers.
- Left out: mostly vendored code in `.repos`, `apps/mobile-nitro`, `apps/desktop`, `infra` and most of the web
  Settings pages.

These will clash most often. The number is how many original commits touched the file from 15 to 26 December 2026:

| Our changed file | Commits |
|---|---|
| `apps/web/src/i18n/translations/*.json` (11 files) | 131 to 134 each |
| `apps/server/src/orchestration-v2/Orchestrator.ts` | 112 |
| `apps/mobile/src/i18n/translations/*.json` (11 files) | 93 to 96 each |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` | 93 |
| `apps/server/src/orchestration-v2/ProjectionStore.ts` | 86 |
| `pnpm-lock.yaml` | 64 |
| `packages/client-runtime/package.json` | 62 |
| `packages/provider-acp/src/server/adapter.ts` | 49 |
| `apps/web/src/components/ChatView.tsx` | 47 |
| `apps/server/src/mcp/OrchestratorMcpService.ts` | 46 |

The original project changes fast, so small, frequent updates are easier than one big one.

## Steps

You need Git 2.45 or newer, and Node. Use Bash or zsh, and run every block in the same terminal window.

### 1. Choose the version

Take the newest stable [release](https://github.com/pingdotgg/t3code/releases) that is newer than our base.
Read its notes for security fixes and database changes. Check that it is really newer: open
`https://github.com/pingdotgg/t3code/compare/<base>...<new>`. It must not say that the new version is behind.

To take one urgent fix only, use the fix's commit as `NEW` and `BASE="$NEW^"` in step 2. Skip step 5 then,
because our base doesn't change.

### 2. Start a branch and get the two versions

Start in a clean copy of this repo. `BASE` is the "Closest original commit" in `SNAPSHOT.md`. For a release,
`NEW` is its tag, such as `v0.1.19`.

```bash
BASE=cc5d6e613c2d91f64993571bc1a32c112c942278
NEW=put-the-new-commit-or-tag-here
```

```bash
git fetch origin && git switch -c update-t3-code origin/main
REPO=$(git rev-parse --show-toplevel)
WORK=$(mktemp -d)
git init -q --bare "$WORK/t3.git" && cd "$WORK/t3.git"
git remote add origin https://github.com/pingdotgg/t3code.git
git fetch -q --depth=2 --no-tags --filter=blob:none origin "$NEW" && NEW=$(git rev-parse 'FETCH_HEAD^{commit}')
case $BASE in *"^") BASE=$(git rev-parse "$NEW^") ;; esac
git fetch -q --depth=1 --no-tags --filter=blob:none origin "$BASE"
git fetch -q --no-tags "$REPO" HEAD && OURS=$(git rev-parse FETCH_HEAD:apps/ai/meshrouter)
```

This downloads file lists first and only the file contents it needs later. The original project's code is not run.

### 3. Merge

Files that we left out are removed from both original versions first. Otherwise each one would be a clash.

```bash
git diff --no-renames --name-only --diff-filter=D "$BASE" "$OURS" > "$WORK/left-out.txt"
printf '%s\n' .agents .claude .cursor .devcontainer .github .macroscope .repos .vite-hooks .vscode \
  apps/desktop apps/docs apps/marketing apps/mobile-nitro evals infra packaging \
  scripts/mobile-audit scripts/mobile-behavior scripts/mobile-e2e scripts/scenarios >> "$WORK/left-out.txt"
mkdir "$WORK/empty"
trim() (
  export GIT_INDEX_FILE="$WORK/index"
  git read-tree "$1"
  git --literal-pathspecs --work-tree="$WORK/empty" rm -rq --cached --ignore-unmatch \
    --pathspec-from-file="$WORK/left-out.txt"
  git write-tree --missing-ok
)
OLD_TREE=$(trim "$BASE")
NEW_TREE=$(trim "$NEW")
git merge-tree --write-tree --merge-base="$OLD_TREE" "$OURS" "$NEW_TREE" > "$WORK/merge.txt"
MERGED=$(head -1 "$WORK/merge.txt")
git diff-tree -r -p --binary --no-renames "$OURS" "$MERGED" > "$WORK/update.patch"
grep '^CONFLICT' "$WORK/merge.txt"
```

The last command lists the clashes. Keep that list for the pull request. Then put the result on your branch:

```bash
cd "$REPO"
git apply --index --whitespace=nowarn --directory=apps/ai/meshrouter "$WORK/update.patch"
```

### 4. Solve the clashes

Text clashes contain `<<<<<<<` marks (first half is ours, second is the original project's). Binary clashes and
"changed here, deleted there" (or "deleted here, changed there") clashes have no marks in the file.
Resolve **every** clash that `grep '^CONFLICT' "$WORK/merge.txt"` listed, not only files with marks.

**Translations.** Don't edit these 22 files by hand. This starts from our version and adds what the original project added or
changed:

```bash
cd "$REPO/apps/ai/meshrouter"
for f in apps/web/src/i18n/translations/*.json apps/mobile/src/i18n/translations/*.json; do
  git -C "$WORK/t3.git" show "$BASE:$f" > "$WORK/old.json"
  git -C "$WORK/t3.git" show "$NEW:$f" > "$WORK/new.json"
  git show "HEAD:./$f" > "$WORK/ours.json"
  node -e '
    const fs = require("fs");
    const [old, now, ours] = process.argv.slice(1, 4).map((p) => JSON.parse(fs.readFileSync(p, "utf8")));
    for (const k in now) if (JSON.stringify(now[k]) !== JSON.stringify(old[k])) ours[k] = now[k];
    fs.writeFileSync(process.argv[4], JSON.stringify(ours, null, 2) + "\n");
  ' "$WORK/old.json" "$WORK/new.json" "$WORK/ours.json" "$f"
done
```

After the code clashes are solved and the packages are installed, run `pnpm i18n:generate` in `apps/web` and in
`apps/mobile`. It drops unused text and adds missing text in English.

**`pnpm-lock.yaml`.** Go back to ours with `git checkout HEAD -- pnpm-lock.yaml`. Solve `package.json` and
`pnpm-workspace.yaml` files first, then run `pnpm install --no-frozen-lockfile` and look at what changed.

**Code.** Keep the original project's fix and put our change back on top of it. Never pick a whole side without reading both.
Keep our gate code: `import "./gate/installGuards"` stays first in `apps/web/src/main.tsx`.

A merge without a clash can still be wrong. Look for these too:

- Every clash listed by `grep '^CONFLICT' "$WORK/merge.txt"` is resolved, and no marks are left: `git grep -nE '^(<<<<<<<|>>>>>>>) ' -- .` must print nothing.
- New original names or T3 addresses: `git diff HEAD -- . | grep -E '^\+.*(T3 C[o]de|t3\.codes)'`.
- New files that belong to something we left out, mostly in `apps/web/src/components/settings`. Remove them.
- Files that we left out but now need. The type check finds the missing imports.
- New server addresses (HTTP routes). Compare them with "Blocked computer routes" in the
  [gate README](../../apps/ai/gate/README.md): a new route is open to a signed-in browser until it is blocked.

### 5. Write down the new base

Put the full commit that `echo "$NEW"` prints in `SNAPSHOT.md` as the closest original commit, and add the date.
The next update starts from it. Keep `LICENSE`.

### 6. Run the checks

Checks run on GitHub for every pull request and every push to `main`. From the root of the repo,
`./checks.sh all` runs the same checks on your computer (or pick parts such as
`./checks.sh types translations gate shared phone web server`), plus the Apple parts, which need a Mac.

The separate commands, from `apps/ai/meshrouter`:

| Check | Command |
|---|---|
| Packages match the lockfile | `pnpm install --frozen-lockfile` |
| Types, lint and format (about 12 GB of memory) | `pnpm check` |
| Translations | `node scripts/i18n-check.ts apps/mobile` and `node scripts/i18n-check.ts apps/web` (or `./checks.sh translations` from the repo root) |
| Tests | `pnpm test` |
| Build | `pnpm build` |
| Mac app, on a Mac with Xcode | `apps/mac/test.sh` |
| Gate, from `apps/ai/gate` | `pnpm typecheck` and `pnpm test` |

Then try the real app with an empty data folder: `T3CODE_HOME=$(mktemp -d) pnpm start`. Add a project, send a
message, stop a run, reload the page and open the chat again. Test the iPhone and Watch apps too if their files
changed.

**Never test an update on your real chats.** An update can change the database (`~/.t3`), and older versions may
not open it afterwards. Back it up before you start the new version for real.

### 7. Open a pull request

Commit, push the branch and open a pull request. List the original version, the clashes and how you solved them, the
checks you ran and the ones you didn't. Someone else reviews it before it is merged. Then delete the temporary
folder: `rm -rf "$WORK"`.

## Trial on 2026-12-26

We ran steps 2 and 3 from our base to the original project's newest commit then,
[`5c83aab974c15be95b2d3b5c0464128c733f4010`](https://github.com/pingdotgg/t3code/commit/5c83aab974c15be95b2d3b5c0464128c733f4010):
175 commits, less than a day of the original project work. The result was thrown away, not merged.

In the parts we use, the original project changed 537 files. We had changed 100 of those too: 67 merged by themselves and
33 clashed.

| Clash | Why |
|---|---|
| `apps/web/src/i18n/translations/*.json` (11 files, 4 places each) | Our new text and removed Settings text sit next to theirs |
| `apps/mobile/src/i18n/translations/*.json` (11 files, 6 or 7 places each) | The same, and our files are laid out differently |
| `pnpm-lock.yaml` (12 places) | We left out whole apps |
| `apps/server/src/peer/PeerMcpClient.ts` | They rewrote error messages where we changed the name |
| `apps/server/src/peer/handoff/ThreadHandoff.ts` | The name, next to new error handling |
| `apps/web/src/components/sidebar/updateEverything.logic.test.ts` | The name, next to a new test case |
| `apps/web/src/components/sidebar/updateEverythingRun.tsx` | The name, on a line they changed |
| `apps/web/src/connection/platform.ts` | The name, in code they rewrote |
| `apps/web/src/appInit.tsx` | They start a new task next to one that we removed |
| `apps/web/src/main.tsx` | They added a first import; ours is the sign-in guard |
| `apps/web/src/components/chat/LinkRequestCard.tsx` | They point to a Settings page that we removed |
| `apps/mobile/src/features/settings/SettingsEnvironmentDetailRouteScreen.tsx` | Both changed when updates are shown |
| `apps/mobile/src/features/threads/thread-list-items.tsx` (2 places) | Both changed the layout of chat rows |

Also found, without a clash:

- `AboutSettingsPanel.browser.test.tsx` is new and tests a Settings page that we left out. Remove it.
- 7 new lines say the original name.
- Two database changes were added (migrations 187 and 188).
- 13 Settings files that we left out were changed. We skip those changes.
