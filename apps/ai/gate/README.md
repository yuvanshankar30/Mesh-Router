# apps/ai/gate (meshrouter.example.com, MeshRouter)

A Cloudflare Worker, `meshrouter-gate`, that signs the owner in and then serves the MeshRouter web app
and proxies to the T3 servers on the owner's computers. It replaces the old `apps/ai/web` page.

## How it works

- The Worker sees every request (`run_worker_first`). Signed out, a page request gets the sign-in
  page, `/signin/{signin.js,signin.css,inter.woff2}` are readable, and everything else is
  `401 {"error":"signed_out"}`.
- Sign-in: Firebase Google sign-in (project `example`). `POST /gate/signin` verifies the ID token
  (RS256, Google's keys, issuer, audience, verified email, `google.com`, signed in within 5 minutes)
  and the two addresses in `src/config.ts`. Every refusal is the same `403`.
- Session: `__Host-mr_session`, 24 h at most and 8 h idle. Only its SHA-256 is stored, in the one
  Durable Object (`Gate`). Only
  `POST /gate/active` counts as use: the page sends it on real input, at most every 5 minutes. An
  open tab talks to the gate by itself, so other traffic does not count.
- `GET /gate/session`, `GET /gate/computers`, `POST /gate/signin|active|signout|signout-all`.
- The phone app signs in through `GET /signin/app?challenge=...`, opened in iOS's own sign-in sheet.
  After Google, `POST /gate/app/code` returns a one-time code (60 s, stored hashed, spent by the
  first try), and the app trades it with its PKCE secret at `POST /gate/app/session` for a normal
  session. Known limit: another app on the phone could copy the `meshrouter://` address and ask for
  its own sign-in. You would still have to accept it, so only continue when you tapped the button.
- The Apple Watch app has no sign-in page. It makes its own PKCE secret and sends the public half to
  the iPhone app, which asks `POST /gate/app/watch` for a one-time code with its own session. The
  watch trades that code and its secret as above. The two are one sign-in:
  signing out on the iPhone, or its 24 hours running out, ends the watch's session as well.
- `/gate/watch/...` (`src/watch.ts`) are the watch's calls: `home`, `thread`, `accounts`, `send` and
  `stop`. Real watches allow no WebSocket, so the gate opens a short one to the computer itself.
- `POST /gate/transcribe` (`src/voice.ts`) is voice typing on every device. It takes one recording (at
  most 16 MB, 30 a minute) and sends it to Groq (`whisper-large-v3-turbo`) with `GROQ_API_KEY`. The
  gate keeps neither the recording nor the text.
- `/env/<id>/...` (`pc`, `mac`) goes to that computer with the prefix removed, the browser's
  cookies, `Origin` and credentials dropped and the computer's own bearer token added.
- WebSockets are relayed by the Durable Object, so sign-out and expiry close them (code 4401).
  At most 32 at once.
- Writes and upgrades need `Origin: https://meshrouter.example.com` exactly.
- Every reply from a computer (except PDF) gets `Content-Security-Policy: sandbox` without
  `allow-same-origin`, on top of the computer's own.
- Limits per minute: sign-in 10 per address and 30 overall; other signed-out calls to `/gate` and
  `/env` 60 per address and 300 overall; signed in 3000 per session.
- Anything that goes wrong inside answers `503` or `401`.

### Blocked computer routes (`src/proxy.ts`)

`/oauth/*`, `/mcp` (and `/mcp/up/*`), `/api/auth/browser-session`, `/api/auth/pairing-token`,
`/api/auth/connect-devices/approve`, `/api/peer-link/*`, `/api/t3-connect/*`,
`/api/connect/link-proof`, `/api/connect/relay-config`, `/api/guest/*` (guest links),
`/api/links/*` (linked environments), `/api/hooks/*` (webhooks),
`/.well-known/oauth-protected-resource*`, `/.well-known/oauth-authorization-server`.
`/api/auth/websocket-ticket*` passes. Check this list again after updating the T3 fork.

Only HTTP routes are filtered. What a signed-in user can do over the app's own RPC WebSocket
(including creating pairing links, if the computer's token allows it) is up to that token's scopes.

### Known limits

- A sandboxed HTML preview cannot load neighbouring files: its requests carry no cookie.
- HTML put in an `srcdoc` frame inherits the app's policy, so its inline scripts do not run.
- Sign-out closes WebSockets, not an HTTP download already in progress.

## Secrets

Two Worker secrets, one T3 bearer token per computer. There are no defaults: without the secret
(or the binding) that computer is offline.

1. On each computer, issue a session token for the gate with the T3 server's CLI:
   `t3 auth session issue --label gate --ttl <lifetime> --token-only` (the default scopes are the
   standard client ones; narrow them with `--scopes`). When it expires, issue and put a new one.
   `apps/ai/ops` does steps 1 and 2 with one command: see `renew` in its README.
2. From `apps/ai/gate`, paste each when asked (never on the command line):
   `pnpm exec wrangler secret put T3_TOKEN_PC` and `pnpm exec wrangler secret put T3_TOKEN_MAC`.

The Firebase values in `wrangler.jsonc` are the public web config, not secrets.

`GROQ_API_KEY` is for voice typing; without it `/gate/transcribe` answers `503`. Run
`python3 apps/ai/ops/set-voice-key.py`: it asks for the key without showing it, checks it with Groq,
and saves it as this Worker secret and in this Mac's Keychain (`meshrouter.groq`).

## Deploy

Only the orchestrator deploys.

1. Each computer needs a Workers VPC service for its T3 port (`wrangler vpc service list`), with its
   id in `vpc_services` in `wrangler.jsonc` (bindings `COMPUTER_PC`, `COMPUTER_MAC`).
2. Check that `meshrouter.example.com` is an authorised domain in Firebase Authentication, that
   `https://example.com/__/auth/handler` is an authorised redirect URI, and that the web API key
   has no HTTP referrer restriction that needs more than a same-origin `Referer`.
3. Build the app: `pnpm exec vp build` in `apps/ai/meshrouter/apps/web`.
4. `pnpm --filter @meshrouter/gate assets` (drops `*.map`, fails on files over 25 MiB).
5. `pnpm --filter @meshrouter/gate test`, then `pnpm exec wrangler deploy` here.
6. Set the two secrets (above).

## Roll back

To an earlier MeshRouter version: `pnpm exec wrangler rollback <version id> --name meshrouter-gate`.

`wrangler rollback` cannot go back to the page from before MeshRouter: Cloudflare refuses to cross
the change that created the `Gate` Durable Object. That page is saved on the owner's Mac with a
script that deploys it again (the `Gate` sessions and the secrets stay, unused):

`"$HOME/Library/Application Support/MeshRouter-rollback/restore-old-page.sh"`

## End all sessions

Signed in: `POST /gate/signout-all` (from the app, or in the browser console on meshrouter.example.com:
`await fetch("/gate/signout-all", { method: "POST" })`). It ends every session and closes their
sockets. It does not end the Google sign-in stored in another device's browser, which can still read
the saved session list in Firestore: for a lost device, also revoke that account's Firebase refresh
tokens. If nobody can sign in, remove the computers' tokens
(`wrangler secret delete T3_TOKEN_PC`, same for `MAC`) and revoke them on the computers.

## Local run

Local only: `src/dev.ts` accepts unsigned Auth emulator tokens and plain `http` computers.

```sh
cp apps/ai/gate/.dev.vars.example apps/ai/gate/.dev.vars   # fill in; gitignored
pnpm emulators                                             # Auth emulator, project demo-meshrouter
pnpm --filter @meshrouter/gate assets                     # after building the app
pnpm --filter @meshrouter/gate dev                        # http://127.0.0.1:8790
```

Use `127.0.0.1`, not `localhost`. The local cookie is `mr_session`, without `Secure`.
