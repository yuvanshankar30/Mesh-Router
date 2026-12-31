# Speed check (MeshRouter through the gate)

`scripts/metrics/gate/gate-metrics.ts` measures the built web app the way a signed-in owner meets it: Chrome through a local copy of the gate (the real Worker code in workerd, run by Miniflare) to a real server holding made-up chats, one very long chat, and replay agents streaming work. It prints a table with a limit for each number and exits 1 when any median is over its limit.

## Run

Needs macOS or Linux, Google Chrome, Node 26.15.1 and pnpm 12.26.0. The gate has its own lockfile and installs esbuild and Miniflare, so install it as well as the app. No emulators, Firebase, internet or running server are needed.

```sh
cd apps/ai/meshrouter
pnpm install --frozen-lockfile
pnpm --filter @meshrouter/web build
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
- The real MeshRouter home is never opened: nothing here uses `~/.meshrouter` or `$MESHROUTER_HOME`. The seed refuses a directory inside either, and the gate's assets are built into the temp dir, not `apps/ai/gate/assets-dist`.
- The only files outside the temp dir are in `--out`, if given.
- Success, failure and SIGINT/SIGTERM all stop the server and its agents, Miniflare, Chrome and the relays, then delete the temp dir unless `--keep` was passed.

## Results

December 28, 2026, MacBook with an Apple M5 and 16 GB, 500 chats, 400 turns in the long chat, 20 working agents, 3 rounds. The Mac was also doing other work, so compare the times loosely. The KB numbers barely change between runs.

| What                                            |  Before | After | Limit |
| :---------------------------------------------- | ------: | ----: | ----: |
| First load until the chats show (ms)            |    1999 |  1591 |  5000 |
| First load: computer to gate, socket (KB)       | **355** |    31 |   200 |
| Open the very long chat (ms)                    |     660 |   240 |  1000 |
| Open it: computer to gate, socket (KB)          | **108** |    13 |   100 |
| Typing: key to screen, median (ms)              |      32 |    24 |    50 |
| Watching the list, agents at work (KB a minute) |     159 |    18 |   500 |
| Watching one working chat (KB a minute)         |     352 |    27 |   500 |
| Page memory (MB)                                |      78 |    77 |   200 |
| Server memory (MB)                              |     327 |   388 |  1000 |

December 30, 2026, the same Mac: version 1 before this work and with all of its parts joined, one round each
with 500 chats, 5 working agents and two 20-second windows. These are counts, so other work on the Mac does
not move them much.

| What                                                   | Before | Joined |
| :----------------------------------------------------- | -----: | -----: |
| First load: requests                                   |    128 |    138 |
| First load: gate to browser (KB)                       |   3678 |   3554 |
| First load: computer to gate, socket (KB)              |    346 |     29 |
| First load: messages the page sends to the computer    |     25 |     23 |
| Open the very long chat: computer to gate, socket (KB) |    103 |     12 |
| Watching one working chat (KB a minute)                |    233 |     17 |
| Back online: messages the page sends to the computer   |     39 |     37 |
| Server left alone for a minute: timers that fired      |    368 |    364 |

One count got worse: the web app loads 21 JavaScript files at startup, not 16 (the limit is 24), and they are a
little larger. The ten more requests are small shared parts of the page, which the browser keeps. The new name of the
project file had made each opened chat ask for it twice; the computer now looks for both names in one read.

**What was wrong:** the gate dropped the browser's request for a compressed live connection and made none of its own, so a computer sent every chat list and answer uncompressed over its home internet line. Now the gate asks for it. The test is "forwards text and binary in order with only the computer's token" in `apps/ai/gate/test/gate.test.ts`.

**Not measured:** the same through a real Cloudflare tunnel. After the first deploy with this change, check that chats open and update on the site.

**Next, if it is ever needed:** the first load sends 3.7 MB from the gate to the browser. Most of it is the app itself, which the browser keeps after the first visit.

## Connect from the phone

`scripts/metrics/gate/connect-metrics.ts` measures how long the iPhone app takes to reach a computer
through the same local gate: until the chat list shows, and until a new chat is accepted. It runs the
app's own connection code with the phone's options in Node, so it needs no simulator, Chrome or web
build. It draws no screen and reads no phone storage: Keychain, SQLite, TLS and phone network time
are not in the numbers.

```sh
cd apps/ai/meshrouter
pnpm install --frozen-lockfile
(cd ../gate && pnpm install --frozen-lockfile)
node scripts/metrics/gate/connect-metrics.ts     # or: vp run report:connect
```

The workload is fixed, because the limits hold for it: 200 made-up chats, 60 ms each way between
the gate and the computer, 20 ms each way between the phone and the gate. It times a first ever
start, a start with the computer saved, and coming back with the socket closed or silently dead. Each
runs with a calm computer and with a busy one, whose server thread is held for 1.5 s and free for
0.2 s, over and over. `--rounds` (5) takes about 4 minutes, `--trace` prints every request of the
last round, and `--out <file>` writes each reading as JSON.

It prints the same kind of table as above and exits 1 when a median is over its limit. The limits are
`CONNECT_LIMITS` in `scripts/metrics/gate/report.ts`. It copies no behaviour of the app that it can
import, but it does keep its own list of the connection options in
`apps/mobile/src/connection/runtime.ts` and of what a new chat waits for before it leaves: change the
check with them. It presses no button, so the app's own tests must show that Send really queues.

### Results

December 30, 2026, MacBook with an Apple M5 and 16 GB, two runs of 5 rounds for each column, taken in
turns, medians of the 10 readings. The Mac also did other work (load 3 to 11). "Before" is the same
check against the code before these changes.

| What (ms)                                   | Before | New phone app only | New app, server and gate | Limit |
| :------------------------------------------ | -----: | -----------------: | -----------------------: | ----: |
| First ever start: chat list shows           |    924 |                914 |                      917 |  1300 |
| First ever start: new chat accepted         |   1266 |               1074 |                     1074 |  1450 |
| Start: chat list shows (saved on the phone) |      6 |                  6 |                        6 |   200 |
| Start: new chat accepted                    |    892 |                524 |                      532 |   750 |
| Back, socket closed: accepted               |    704 |                527 |                      527 |   700 |
| Back, socket silently dead: accepted        |   1628 |                978 |                      980 |  1350 |
| Busy: first ever start: accepted            |   6120 |               4884 |                     4929 |  7000 |
| Busy: start: chat list shows                |      4 |                  6 |                        6 |   200 |
| Busy: start: accepted                       |   4295 |               2480 |                     2484 |  4200 |
| Busy: back, socket closed: accepted         |   2851 |               2504 |                     2518 |  3400 |
| Busy: back, socket silently dead: accepted  |   4230 |               2854 |                     2826 |  4400 |

All of this gain comes with the phone app: the new server and gate add nothing here. They help in
cases this check does not have: a server whose disk or database is stuck, and big chats over a slow
upload line (below). The code before goes over four of these limits. A busy computer answers in steps
of about 1.7 s, so those rows move by some hundreds of milliseconds from run to run: run again before
believing a busy row that is only just over.

### The gate's share

The same date and Mac, the local gate with 10 Mbit/s from the computer and 60 ms each way, median of
7 requests. The gate used to ask a computer for uncompressed answers.

| Read through `/env/<id>`          | Computer to gate before (KB) | After (KB) | Before (ms) | After (ms) |
| :-------------------------------- | ---------------------------: | ---------: | ----------: | ---------: |
| Chat list, 300 chats              |                          173 |         13 |         303 |        167 |
| A very long chat, its latest part |                          189 |         22 |         292 |        154 |
| A very long chat, all of it       |                         7462 |        798 |        6366 |        904 |

`GET /gate/computers` with a computer that does not answer took 3 s every time. It now takes 1 s once
that computer has not answered three times in a row.

**Not measured:** a real Cloudflare tunnel, a real iPhone, and how the real tunnel behaves for a
computer that is off (it may fail at once, and then there was no 3 s wait). After the first deploy
with this gate, open a long chat on the site and on the phone: it must load, not only load faster.

## Everywhere else

December 30, 2026, the same Mac, which also did other work, so compare a row only with itself. Each
row was measured old and new in turns, on made-up homes with stand-in agents. "Round one" is the
connection work above. A dash means it was not measured on its own.

| What                                                            | Before round one | After round one |        Now |
| :-------------------------------------------------------------- | ---------------: | --------------: | ---------: |
| Start on the phone: new chat accepted (ms)                      |              938 |             664 |        600 |
| Back, socket silently dead: accepted (ms)                       |             1736 |            1120 |       1046 |
| Busy computer: start: accepted (ms)                             |             6114 |            4144 |       4176 |
| New chat: agent has the prompt until its first words show (ms)  |                - |            3112 |        461 |
| Next message: the same (ms)                                     |                - |            3109 |        479 |
| New chat: Send until first words show (ms)                      |                - |            3535 |        915 |
| Phone JavaScript until Home, processor time in Node (ms)        |                - |             488 |        355 |
| Phone: rows redrawn when one chat of 300 changes                |                - |              14 |          1 |
| Web: typing in the very long chat, key to screen, median (ms)   |                - |              24 |         16 |
| Web: first load                                                 |                - |         3657 KB |    3524 KB |
| Dictation: size of 2 s, 5 s and 15 s of speech sent (KB)        |                - |      35, 48, 89 | 11, 24, 66 |
| Idle server, 10 accounts: programs started in 9 check intervals |                - |              67 |         32 |
| The same, window in front, 6 intervals                          |                - |             128 |         65 |

- **Connecting did not change after round one**, and the last two columns of those rows differ only
  by chance. They are medians of 10 readings at load 15 to 36, so they are higher than in the table
  above, which was taken on a quieter Mac.
- **First words** come sooner because the first sentence no longer waits for a whole paragraph. The
  stand-in agent writes at a steady pace, so a real one gains more or less.
- **Phone** rows are Node, not an iPhone. They rank changes and say nothing about seconds on a phone.
- **The web app's first load** makes one round trip fewer. The time gained is within the noise.

**Not measured:** a real iPhone or Watch, real agents and accounts, a real speech service, and the
real tunnel.
