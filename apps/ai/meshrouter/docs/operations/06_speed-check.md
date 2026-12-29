# Speed check (MeshRouter through the gate)

`scripts/metrics/gate/gate-metrics.ts` measures the built web app the way a signed-in owner meets it: Chrome through a local copy of the gate (the real Worker code in workerd, run by Miniflare) to a real server holding made-up chats, one very long chat, and replay agents streaming work. It prints a table with a limit for each number and exits 1 when any median is over its limit.

## Run

Needs macOS or Linux, Google Chrome, Node 26.15.1 and pnpm 12.26.0. The gate has its own lockfile and installs esbuild and Miniflare, so install it as well as the app. No emulators, Firebase, internet or running server are needed.

```sh
cd apps/ai/meshrouter
pnpm install --frozen-lockfile
pnpm --filter @t3tools/web build
(cd ../gate && pnpm install --frozen-lockfile)
node scripts/metrics/gate/gate-metrics.ts
```

With the defaults (500 chats in 25 projects, 400 turns in the long chat, 20 working agents, 5 rounds of two 30-second windows) this takes about 10 minutes on a recent Mac; slower machines take longer. Most of it is the rounds. The flags change the workload:

- `--chats` (500), `--projects` (25), `--long-turns` (400), `--agents` (20), `--rounds` (5), `--window` (30, in seconds). `--chats` must be more than `--agents`.
- `--chrome <path>` uses that Chrome binary instead of looking for Google Chrome.
- `--out <dir>` writes `home.png`, `long.png` and `working.png` from the first round and `result.json` with every reading.
- `--keep` keeps the temporary home and prints its path instead of deleting it.

The replayed agent stream is finite. A run that outlasts it stops with `The agents stopped early (<status>): use fewer rounds.` Lower `--rounds` (or `--window`) and run again; the default workload fits.

## Reading the result

The terminal gets a small table after the progress lines:

- The first line is the workload, the second the machine (CPU, memory and load).
- Each row is `What | Median | Lowest to highest | Limit`. The median is across rounds; the range shows the spread.
- Any failing row is listed after the table as `over its limit: <name> (<limit>)`. No such lines and exit code 0 means every median is within its limit.

Limits and labels live in `scripts/metrics/gate/report.ts`. The numbers are machine-sensitive: run on an otherwise idle machine on wall power, and compare runs on the same machine with the same workload. Use `--out` and `result.json` when comparing before and after a change.

## What it touches

- Everything it writes is under a fresh directory in the system temp dir: the database, settings, replay projects, server log, built gate assets, and a `home`/`tmp` for child processes. A private `bin` holding only `node`, put first on `PATH`, keeps the server from finding real agents or their sign-ins.
- The server runs on a random loopback port with `--base-dir` in that temp dir; the gate and relays get random local ports. The gate gets a short-lived session token issued by that server.
- Chrome runs in a fresh profile with its resolver set to reach only `127.0.0.1`.
- The real MeshRouter home is never opened: nothing here uses `~/.t3` or `$T3CODE_HOME`. The seed refuses a directory inside either, and the gate's assets are built into the temp dir, not `apps/ai/gate/assets-dist`.
- The only files outside the temp dir are in `--out`, if given.
- Success, failure and SIGINT/SIGTERM all stop the server and its agents, Miniflare, Chrome and the relays, then delete the temp dir unless `--keep` was passed.

## Results

December 28, 2026, MacBook with an Apple M5 and 16 GB, 500 chats, 400 turns in the long chat, 20 working agents, 3 rounds. The Mac was also doing other work, so compare the times loosely. The KB numbers barely change between runs.

| What | Before | After | Limit |
| :-- | --: | --: | --: |
| First load until the chats show (ms) | 1999 | 1591 | 5000 |
| First load: computer to gate, socket (KB) | **355** | 31 | 200 |
| Open the very long chat (ms) | 660 | 240 | 1000 |
| Open it: computer to gate, socket (KB) | **108** | 13 | 100 |
| Typing: key to screen, median (ms) | 32 | 24 | 50 |
| Watching the list, agents at work (KB a minute) | 159 | 18 | 500 |
| Watching one working chat (KB a minute) | 352 | 27 | 500 |
| Page memory (MB) | 78 | 77 | 200 |
| Server memory (MB) | 327 | 388 | 1000 |

**What was wrong:** the gate dropped the browser's request for a compressed live connection and made none of its own, so a computer sent every chat list and answer uncompressed over its home internet line. Now the gate asks for it. The test is "forwards text and binary in order with only the computer's token" in `apps/ai/gate/test/gate.test.ts`.

**Not measured:** the same through a real Cloudflare tunnel. After the first deploy with this change, check that chats open and update on the site.

**Next, if it is ever needed:** the first load sends 3.7 MB from the gate to the browser. Most of it is the app itself, which the browser keeps after the first visit.
