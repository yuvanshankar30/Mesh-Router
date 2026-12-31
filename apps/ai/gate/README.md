# The gate

A Cloudflare Worker, `meshrouter-gate`, that signs people in and then serves the MeshRouter web app
and proxies to the MeshRouter servers on each person's own computers. You only need it for your own website.

**To set one up, follow [Set up your own website](../../../docs/guides/web-app.md).** This page explains how
the gate works and how to run it locally. `meshrouter.example.com` stands for your own site.

## How it works

- The Worker sees every request (`run_worker_first`). Signed out, a page request gets the sign-in
  page (with the header `x-meshrouter-signin: 1`, so the Mac app treats it as signed out without
  drawing Google's page), `/signin/{signin.js,signin.css,inter.woff2}` are readable, and everything
  else is `401 {"error":"signed_out"}`. A cookie for a removed device (or after **Sign out
  everywhere**) gets `401 {"error":"signed_out","removed":true}`; an expired cookie does not.
- Sign-in: Firebase Google sign-in (the project in the hosting settings). `POST /gate/signin`
  verifies the ID token (RS256, Google's keys, issuer, audience, verified email, `google.com`,
  signed in within 5 minutes) and that the email belongs to someone in the hosting settings. Every refusal is the
  same `403`.
- One function, `computersOf` in `src/settings.ts`, says which computers a signed-in email owns. It is the only code
  that reads the full list for a request, so another person's computer answers exactly like one that does not exist.
  The Worker asks it first, and the `Gate` object again for live connections, on every message from the browser.
- Sessions: `__Host-mr_session`. Only its SHA-256 is stored, in the one Durable Object (`Gate`). A
  browser session lasts **24 h at most and 8 h idle**. A connected device session (and its Apple
  Watch) lasts **30 days at most and 14 days idle**. Only `POST /gate/active` counts as use: the page
  sends it on real input, at most every 5 minutes. An open tab talks to the gate by itself, so other
  traffic does not count.
- `GET /gate/session` gives `createdAt` (when this sign-in began), `expiresAt` (the session's max
  end) and `endsAt` (the earlier of that and the idle end). Asking is not use. The web app names
  stored data by `createdAt`, so changing a limit does not wipe a signed-in person's drafts.
- Website routes: `GET /gate/session`, `GET /gate/computers`,
  `POST /gate/signin|active|signout|signout-all`. `signout-all` ends the caller's own sessions, not other people's.
- The saved chat list (`src/saved.ts`), which the apps show for a computer that is offline:
  - `GET /gate/saved` gives `{rows}`: the caller's rows for their own computers, the newest first, at most 1000.
  - `POST /gate/saved` `{upsert: [row], remove: [{computer, sessionId}]}` saves and removes, at most 50 together and
    128 KB, and answers `204`. A row has exactly `sessionId`, `computer`, `title`, `status`, `provider`,
    `accountLabel`, `createdAt`, `updatedAt` and `summary`; anything else is `400`. One row for a computer that is
    not the caller's makes it `404 {"error":"unknown_computer"}`, and nothing is written.
  - Each person keeps at most 5000 rows, and the oldest go first.
- Connecting an iPhone or Mac app with a code (only a website session may call `/gate/devices…`;
  devices and watches get `403 {"error":"website_only"}`):
  - The website opens `/signin/connect`, a separate gate page with the sign-in page's rules so the
    main web app never loads Google's scripts or sees the code.
  - `POST /gate/devices/code` `{idToken}` checks a fresh Google sign-in (under 5 minutes) and
    returns a one-time code (256 random bits, stored hashed, 5 minutes from making to finishing).
    A new code replaces any older code from the same browser session.
  - `GET /gate/devices/code` returns `{state, name, number}` (never the code).
  - `POST /gate/app/connect` `{code, challenge, name}` claims the code (no session; refuses requests
    with `sec-fetch-site`) and returns a 4-digit `{number}`. The first claim wins.
  - `POST /gate/devices/approve` `{number}` marks that request approved.
  - `POST /gate/app/connect/finish` `{code, verifier}` (refuses `sec-fetch-site`) returns `202`
    while waiting, `204` with the session cookie once approved, or `403 refused`.
  - `GET /gate/devices` lists the caller's own sessions (`id`, `name`, `email`, `createdAt`, `seenAt`, `current`,
    `watch`). `POST /gate/devices/remove` `{id}` ends that session, closes its sockets and ends its
    watch.
  - Run `apps/ai/ops/check-gate.sh <site-url>` before installing new app builds: it sends `{}` to
    `/gate/app/connect` and expects `403 {"error":"refused"}` (older gates answer `401`).
- Older app sign-in (kept until old builds are replaced): the phone app signs in through
  `GET /signin/app?challenge=...`, opened in iOS's own sign-in sheet. After Google,
  `POST /gate/app/code` returns a one-time code (60 s, stored hashed, spent by the first try), and
  the app trades it with its PKCE secret at `POST /gate/app/session` for a normal session. Only
  continue a sign-in that you started yourself.
- The Apple Watch app has no sign-in page. It makes its own PKCE secret and sends the public half to
  the iPhone app, which asks `POST /gate/app/watch` for a one-time code with its own session (a
  watch may not vouch for another watch). The watch trades that code and its secret at
  `POST /gate/app/session`. The two are one sign-in: signing out or removing the iPhone, or its
  session running out, ends the watch's session as well.
- `/gate/watch/...` (`src/watch.ts`) are the watch's calls: `home`, `thread`, `accounts`, `send`,
  `stop` and `stop-agents`. `thread` also counts the running agents of the chat's job
  (`src/job.ts`), and `stop-agents` stops them, except a provider's own and any that may belong to
  another chat. Both say when a linked computer did not answer. The count waits at most 3 s for one,
  then leaves it out for a minute. Real watches allow no WebSocket, so the gate opens a short one to
  the computer itself.
- `POST /gate/transcribe` (`src/voice.ts`) is the gate's voice typing for the browser and the Mac app,
  and for the iPhone app and Watch when no owner Groq key is saved (the app not when speech on the
  iPhone is chosen). The iPhone app, its keyboard and the Watch use the owner's own key straight to
  Groq when they have one, and do not call this route.
  It takes one recording (at most 16 MB, 30 a minute for each person) and sends it to Groq
  (`whisper-large-v3-turbo`) with the voice secret (`GROQ_API_KEY` by default). The gate keeps neither the recording nor the text.
  `GET /gate/voice` says `{ available }`; the browser, Mac and phone apps ask it before the microphone
  opens when they would use this route, so a missing key is known before speaking.
- `/env/<id>/...` (one of the caller's own computers, such as `pc` or `mac`) goes to that computer with the prefix removed, the browser's
  cookies, `Origin` and credentials dropped and the computer's own bearer token added.
- WebSockets are relayed by the Durable Object, so sign-out and expiry close them (code 4401).
  At most 32 at once for each person.
- [Localhost on iPhone](../meshrouter/docs/user/browser.md#localhost-on-iphone) uses
  `/env/<id>/api/preview/tunnel`: one WebSocket for each open connection of the page, and each counts
  toward the 32.
- Writes and upgrades need the configured origin exactly.
- Every reply from a computer (except PDF) gets `Content-Security-Policy: sandbox` without
  `allow-same-origin`, on top of the computer's own.
  A PDF is sent on as exactly `application/pdf`, because browsers believe the last type in a list. A
  computer cannot send `x-meshrouter-signin`, and the web app and the iPhone ask `/gate/session`
  before they believe a `signed_out` that came from a computer's address.
- `GET /gate/computers` asks each computer whether it accepts the gate's token. If not, the computer
  is `online` with `problem: "token"`, and the apps say to issue a new one (see Secrets). A computer
  has 3 s to answer. One that did not answer three times in a row holds the list for only 1 s; it is
  still asked for the full 3 s, so a computer that is back shows in a later list.
- The gate asks a computer for gzip and passes the packed answer on unopened, so a big chat crosses
  the computer's upload line about 9 to 14 times smaller. The gate's own reads ask for plain text.
- A computer that accepts a connection but never answers is given up on: 10 s to open a WebSocket
  (90 s for the preview browser's, which the computer may have to install first), 30 s for the first
  byte of a read. Writes have no limit.
- Limits per minute: sign-in 10 per address; `/gate/app/connect` and
  `/gate/app/connect/finish` share 60 per address (neither has a shared cap, so a stranger cannot
  lock people out); making connect codes 10 per session; other signed-out calls to `/gate` and
  `/env` 60 per address and 300 overall; `/gate/saved` 120 for each person; signed in 3000 per
  session. An IPv6 address counts as its whole `/64` network.
- Each person has at most 100 sessions. One more ends the one that was unused the longest.
- A computer's status over 64 KB, or an answer for the watch over 16 MB, counts as no answer. The 16 MB limit is for plain requests, not for live connections.
- Anything that goes wrong inside answers `503` or `401`.

### Blocked computer routes (`src/proxy.ts`)

`/oauth/*`, `/mcp` (and `/mcp/up/*`), `/api/auth/browser-session`, `/api/auth/pairing-token`,
`/api/auth/connect-devices/approve`, `/api/peer-link/*`, the MeshRouter Connect linking routes,
`/api/connect/link-proof`, `/api/connect/relay-config`, `/api/guest/*` (guest links),
`/api/links/*` (linked environments), `/api/hooks/*` (webhooks),
`/.well-known/oauth-protected-resource*`, `/.well-known/oauth-authorization-server`.
`/api/auth/websocket-ticket*` passes. Check this list again after updating the MeshRouter fork.

Only HTTP routes are filtered. What a signed-in user can do over the app's own RPC WebSocket
(including creating pairing links, if the computer's token allows it) is up to that token's scopes.

### Known limits

- A sandboxed HTML preview cannot load neighbouring files: its requests carry no cookie. The app says
  so above the page and offers its preview browser instead.
- HTML put in an `srcdoc` frame inherits the app's policy, so its inline scripts do not run.
- Sign-out closes WebSockets, not an HTTP download already in progress.

## Secrets

One Worker secret per computer, its MeshRouter bearer token. There are no defaults: without the secret
(or the binding) that computer is offline. The Watch leaves it out unless neither is set up.

The [website guide](../../../docs/guides/web-app.md#5-build-deploy-and-sign-in) shows how to make and save
them, such as `MESH_TOKEN_PC` and `MESH_TOKEN_MAC`. `pnpm settings` lists the names your settings need, and
`apps/ai/ops` makes and saves one with one command: see [`renew`](../ops/README.md#the-two-tokens). The
tokens have the standard client scopes; narrow them with `--scopes`.

The Firebase values in the settings are the public web config. Keep bearer tokens and voice keys in Worker secrets.

`GROQ_API_KEY` is the gate's own key for `/gate/transcribe`; without it that route answers `503`. It
stays on the gate and is never sent to a phone or Watch. The iPhone app, its keyboard and the Watch
now hold the owner's own Groq key in the Keychain and send it only to Groq; with that key they do
not use the gate's key. Run `python3 apps/ai/ops/set-voice-key.py`: it asks for the key without
showing it, checks it with Groq, and saves it as this Worker secret and in this Mac's Keychain
(`meshrouter.groq`).

## Hosting settings

Copy `apps/ai/settings.example.json` to the ignored `apps/ai/settings.json`. Fill in the
HTTPS origin, Worker name, [people](#people), public Firebase project/web app configuration, each
computer's ID, display label, owner and VPC service ID, and the Apple app bundle ID if building apps.
Use your existing computer IDs, Worker name and origin when migrating an existing site. The default
secret name stays `MESH_TOKEN_<ID>` (uppercase, dashes become underscores); override it with
`tokenSecret` if necessary. The optional `voiceSecret` defaults to `GROQ_API_KEY`.
Existing Worker secrets and sessions can stay in place. An email removed from the list loses access.
The gate shows a setup page with HTTP 503 when the `GATE_SETTINGS` binding is missing or invalid.

### People

```json
"people": [
  { "id": "owner", "emails": ["you@example.com"] },
  { "id": "person-b", "emails": ["b@example.com"] }
],
"computers": [
  { "id": "mac", "label": "MacBook", "owner": "owner", "vpcServiceId": "YOUR_VPC_SERVICE_ID" }
]
```

Every computer has one owner, and only that person can see or use it. To anyone else it is the same as a computer that
does not exist. One person may have more than one email. The check refuses a computer whose owner is missing or not in
`people`, and an email that is there twice.

An older file with only `allowedEmails` still works and means what it always did: one person, with all those emails, who
owns every computer. Its computers name no `owner`. A file with both `people` and `allowedEmails` is refused. When you
change an older file, give yourself the id `owner`, and your saved chat list and sign-ins stay. Anyone else who was in that
file signs in again.

When an email moves to another person, everything it had signed in ends. Never give a person's id to someone else: the saved
chat list belongs to the id. For the same reason, changing someone's id signs them out and deletes their saved chat list.

The reasons, and the tests, are in the [design](../../../docs/guides/people-design.md).

**Before you add anyone:** test 10 of that design must have passed on your test copy. Tell the person that the gate
holds a token for their computer, so you could use that computer as them. Someone who does not want that should
[run their own copy](../../../docs/guides/meshrouter-setup.md).

To add someone:

1. Add them to `people`, and their computer to `computers` with their id as `owner`. Use a computer id that was never
   someone else's. Make its tunnel and private link as in [step 4 of the website guide](../../../docs/guides/web-app.md#4-connect-each-computer).
   Send them the tunnel token privately.
2. They install the server on their computer, make a gate token there with the command below and send it to you
   privately. The command copies the token and does not show it. `renew` is only for your own computers: it saves the
   token with your Cloudflare sign-in.
3. Save that token as the Worker secret that `pnpm settings` names (`pnpm exec wrangler secret put MESH_TOKEN_...` asks
   for it), then run `pnpm release`. They sign in with Google.

On their Mac, in Terminal:

```sh
R="$HOME/Library/Application Support/MeshRouter/runner"
MESHROUTER_HOME="$R/data" "$R/MeshRouter" "$R/app/dist/bin.mjs" auth session issue --label gate --ttl 90d --token-only | pbcopy
```

On their Windows PC, in PowerShell opened with "Run as administrator":

```powershell
$env:MESHROUTER_HOME = 'C:\meshrouter\data'
& C:\meshrouter\node\node.exe (Get-Content C:\meshrouter\bin\server-path.txt -Raw).Trim() auth session issue --label gate --ttl 90d --token-only | Set-Clipboard
```

An older install keeps the folder it has: `meshrouter.sh status` or `meshrouter.ps1 status` shows it.

The token works for 90 days. In its last week their computer shows a message that says to run `renew`: they run the
command above again instead, and you save the new token.

To remove someone:

1. Take them and their computers out of the settings and run `pnpm release`. When the gate starts with the new settings
   it ends their sign-ins, unused codes and live connections, and deletes their saved chat list. A download that is
   already running can still finish.
2. Delete their computers' Worker secrets (`pnpm exec wrangler secret delete MESH_TOKEN_...`), private links and tunnels,
   and their account in Firebase Authentication.
3. They end the gate's session on their own computer. Their chats and files stay there.

Do not go back to an older version with a plain Cloudflare rollback after that: it brings the old list of people back too.

### Upgrade an existing Worker

Update the server on each computer first, then the site: see [Put a new version live](../../../docs/guides/production.md).

1. Record the active Cloudflare version ID and save the existing configuration outside the checkout
   for reference. Keep its Worker name, domain, computer IDs, bindings and secrets.
2. Fill in the fixed `apps/ai/settings.json` and run `pnpm settings check`. The next release
   replaces any old local `wrangler.jsonc`. Use `pnpm release` to deploy the new binding with the code.
3. Verify sign-in with an allowed account and verify that a removed account is refused.

From `apps/ai/gate`, `pnpm settings check` validates the file. `pnpm settings` generates
`wrangler.jsonc`; regenerate it whenever settings change. Apple and app builds can select another
settings file with an absolute `MESHROUTER_SETTINGS` path. The release commands require that
variable to be unset and use the fixed live or test file.
The local emulator's made-up configuration is in `wrangler.dev.jsonc`.

## Deploy

Only the owner approves deployment. Install both packages with `pnpm install --frozen-lockfile`.
In Cloudflare, create a distinct private VPC service for each computer's chosen server port.
Use its service ID in the settings. Enable Google sign-in in the configured Firebase project,
authorize the site's domain and the auth domain's `/__/auth/handler` redirect URI.
From `apps/ai/gate`, run `pnpm release`. This generates the configuration, builds the web
app and sign-in assets, typechecks, tests, then deploys. The new code works at once, in the
`Gate` Durable Object too (`--durable-objects-code-update-mode immediate`). Provision the computer and optional
voice secrets on that Worker. A new computer without a token is offline.
The saved chat list is in the gate's own storage and needs no setup.

For the full step-by-step setup, see [`docs/guides/web-app.md`](../../../docs/guides/web-app.md).
Check the deployed site with `apps/ai/ops/check-gate.sh <your site>`.

## Separate test site and rollback

Copy `apps/ai/settings.test.example.json` to the ignored `apps/ai/settings.test.json`.
Use a separate HTTPS domain, Worker, Firebase project and web app, list of people,
Apple bundle ID, secret names and VPC service for a test computer. The test computer must use
its own data, token and tunnel, with no peer links or credentials granting access to live computers.
Release and rollback look up the actual Cloudflare tunnel IDs for both sets of VPC services and
stop if the tunnels overlap or the lookup fails. The owner must also verify that the test tunnel and
computer have no routes or credentials granting access to live computers.

From `apps/ai/gate`:

- `pnpm settings check test` checks the test settings against the live settings.
- `pnpm settings generate test` generates the ignored `wrangler.test.jsonc`. Provision the test
  secrets using `pnpm exec wrangler secret put MESH_TOKEN_TEST_PC -c wrangler.test.jsonc` and the
  configured voice secret if needed. Use separate credentials.
- `pnpm release:test` builds, tests and deploys the test site. Record the source commit of each
  successful release.
- `pnpm rollback:test <previous-test-commit>` rebuilds the chosen revision in a temporary
  directory with today's test Worker configuration and allowlist. It preserves the deployed
  Durable Object migration state. Fix forward if the old code cannot read today's settings or use
  today's Durable Objects. The first test deployment must be approved by the owner.

The test commands refuse shared domain/auth domain, Worker name, Firebase project/key/app ID,
secret names, VPC service IDs and Apple bundle IDs. They require a complete live settings file.

For an emergency live rollback, including the first release with checked settings, run
`pnpm exec wrangler rollback <id> -c wrangler.jsonc --durable-objects-code-update-mode immediate` after confirming the Worker name and version ID.
Cloudflare can restore an older list of people, including anyone you have since removed. Check the
old list before restoring. Use a forward fix if you cannot safely restore the version.

## End all sessions

In the account menu, open **Devices** and choose **Sign out everywhere**. It ends every session of yours, clears
your pending codes and closes your sockets. Other people stay signed in. It does not end the Google sign-in stored in
another device's browser. To cut everyone off, delete the computers' token secrets. For a lost or stolen device, or
if nobody can sign in, see [step 8 of the website guide](../../../docs/guides/web-app.md#8-lost-or-stolen-device).

## Local run

Local only: `src/dev.ts` accepts unsigned Auth emulator tokens and plain `http` computers. The gate
has its own lockfile, so install it here as well as the app. Needs Node 26.15.1 and pnpm 12.26.0.

1. Build the app, in `apps/ai/meshrouter`: `pnpm install --frozen-lockfile`, then `pnpm build`.
2. Start a MeshRouter server there with its own folder and port, and leave it running:
   `node apps/server/dist/bin.mjs serve --base-dir ~/.meshrouter-gate --port 3000`. In another terminal, make
   its token: `node apps/server/dist/bin.mjs auth session issue --base-dir ~/.meshrouter-gate --label gate --ttl 1d --token-only`.
3. In `apps/ai/gate`:

```sh
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars   # set DEV_COMPUTER_PC to that server and MESH_TOKEN_PC to its token
pnpm assets                      # copies the built app and makes the sign-in page
pnpm emulators                   # Google sign-in stand-in; leave it running
```

4. In a second terminal, in `apps/ai/gate`: `pnpm dev`, then open `http://127.0.0.1:8790`. In the
   sign-in window choose **Add new account** and use an email from `GATE_SETTINGS.allowedEmails` in `wrangler.dev.jsonc`.

Use `127.0.0.1`, not `localhost`. The local cookie is `mr_session`, without `Secure`.

## Offline alerts

Add the optional `monitoring` object in the checked settings file:

```json
"monitoring": {
  "format": "ntfy",
  "webhookSecret": "MONITOR_WEBHOOK"
}
```

Choose `ntfy`, `slack` or `discord`. For ntfy.sh choose a long, unguessable topic and
subscribe to it in the ntfy app. For Slack or Discord create an incoming webhook in your
chosen channel. Keep the complete HTTPS address secret. From `apps/ai/gate`, generate
the configuration and provision its secret without placing the address on a command line:

```sh
pnpm settings
pnpm exec wrangler secret put MONITOR_WEBHOOK
```

For the test Worker use `MONITOR_WEBHOOK_TEST` (or its configured secret name) and
`-c wrangler.test.jsonc` after generating the test config. Release the configured Worker
after owner approval. Use a separate receiver or topic for test. To turn monitoring off, remove the
`monitoring` settings and release again. This clears the cron schedule. A missing or invalid secret
makes an already configured schedule skip all monitoring work.

Every five minutes the gate checks the same authenticated computer endpoint as the
computer list. After two consecutive misses it sends one “can't be reached” alert.
This covers a stopped tunnel, unreachable computer or refused token. After the first
successful check it sends one recovery. Messages contain the configured Worker name, display label,
state and time (UTC). Use non-private display labels. The receiver's address, computer responses and chat data never appear in messages or application logs.
Pending alerts and their retry deadlines survive restarts. The cron checks computers independently
of session alarms. Each tick records its claims before probing and drops delayed ticks from earlier
intervals. The gate saves the observations before contacting the receiver. Failed deliveries back
off, and persistent flapping while the receiver is unavailable keeps the oldest pending transition
and the latest state. A receiver that accepts a request but loses its acknowledgment can see a retry.

The gate cannot report its own outage. Schedule the [independent site check](../ops/README.md#site-monitor)
on a computer separate from the gate.

Budget per configured copy: 288 cron invocations and Durable Object calls/day. Each tick makes at
most 20 probes and four delivery attempts. Lists longer than 20 rotate between ticks. These checks
use the existing Worker and Durable Object, with no additional paid services. The independent
monitor adds up to 288 site probes/day. Its fallback connectivity checks run only on a failed site
probe.

To verify before going live, provision the test copy, run the site check on a separate
computer, stop the test tunnel or test server for two polls, then restart it. Expect
one unreachable and one recovery. Repeat by taking the test site itself offline and
bringing it back. Keep the live service running.
