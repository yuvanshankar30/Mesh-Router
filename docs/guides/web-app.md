# Set up your own web app

You don't need this to use MeshRouter on one computer. The iPhone and Watch apps do need it.

The website sits behind Google sign-in. Only you (and any email you add) can sign in on the website.
You then connect your iPhone or Mac app with a one-time code from **Devices**. The Mac app also opens
this Mac's own server with no website; you only need the website on a Mac to reach all your computers.

This guide uses only example values like `meshrouter.example.com` and `you@example.com`. Replace them
with your own, and keep your real values out of public commits.

## 1. What you need

- A Cloudflare account with your own domain (for example `example.com`).
- A Firebase project for Google sign-in.
- MeshRouter's server set up on each computer you want to reach. The gate knows two computers: `pc`
  and `mac`.
- On your computer: Node 26.15.1 and pnpm 12.26.0.
- On each computer you connect to the website: `cloudflared` 2025.7.0 or newer.

You should have your domain visible in Cloudflare before you continue.

## 2. Set up your own Google sign-in

1. Go to the Firebase console and create a new project (for example `example`).
   You should see the new project's dashboard.
2. Open **Project settings > General** and add a **Web app**.
   You should see a config block with `apiKey`, `authDomain`, `projectId` and `appId`. Copy those
   four values somewhere private.
3. Open **Authentication > Sign-in method** and turn on **Google**.
   You should see Google listed as **Enabled**.
4. Open **Authentication > Settings > Authorized domains** and add your site's host name (for example
   `meshrouter.example.com`).
   You should see your host name in the list.
5. In Google Cloud Console (for the same project), check your OAuth client allows the redirect URI
   `https://<your-auth-domain>/__/auth/handler`.
   If your web API key has HTTP referrer limits, make sure it allows same-origin requests from your
   site.

## 3. Put your values in three files

Do not commit your real values to a public repo. Keep them in a local copy or a private branch.

1. Open `apps/ai/gate/src/config.ts`.
   Replace the example addresses in `ALLOWED_EMAILS` with your own email addresses (for example
   `you@example.com`).
   > **Important:** Every email in this list has full power over all computers and devices. Any
   > listed email can see and remove every connected device.
2. Open `apps/ai/gate/src/index.ts`.
   - Set `PROJECT_ID` to your Firebase `projectId`.
   - Set `ORIGIN` to your full site address with `https://` and no slash at the end (for example
     `https://meshrouter.example.com`).
3. Open `apps/ai/gate/wrangler.jsonc`.
   - Under `routes`, set `pattern` to your site host name (for example `meshrouter.example.com`).
   - Under `vars`, set `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN` and `FIREBASE_APP_ID` from step 2.
   - Leave `vpc_services` for step 4, where you get each computer's service id.

You should now have no `example` values left in those three files except the two `vpc_services` ids.

## 4. Connect each computer

Each computer connects to Cloudflare over a private tunnel. No public port is opened.

1. Create a Cloudflare Tunnel and a private Workers VPC service for each computer you want to reach:
   - Mac runner: port `47821`. Follow [`apps/ai/ops/README.md`](../../apps/ai/ops/README.md#mac-mac).
   - Windows PC: port `47820`. Follow
     [`apps/ai/ops/windows/README.md`](../../apps/ai/ops/windows/README.md).
   You should see each tunnel running and each VPC service listed by `wrangler vpc service list`.
2. Copy each VPC service id into `apps/ai/gate/wrangler.jsonc` under `vpc_services` (`COMPUTER_PC`
   for `pc`, `COMPUTER_MAC` for `mac`).
3. On each computer, create a session token for the gate.
   - With `t3` on your `PATH`:

     ```bash
     t3 auth session issue --label gate --ttl 90d --token-only
     ```

   - With a built MeshRouter server (for example on the Mac runner):

     ```bash
     "$HOME/Library/Application Support/MeshRouter/runner/MeshRouter" \
       "$HOME/Library/Application Support/MeshRouter/runner/app/dist/bin.mjs" \
       auth session issue \
       --base-dir "$HOME/Library/Application Support/MeshRouter/runner/t3" \
       --label gate --ttl 90d --token-only
     ```

   You should see one long token printed. Copy it without sharing or committing it.
4. From `apps/ai/gate`, save each token as a Worker secret. Paste the token only when prompted:

   ```bash
   pnpm exec wrangler secret put T3_TOKEN_PC
   ```

   ```bash
   pnpm exec wrangler secret put T3_TOKEN_MAC
   ```

   You should see Cloudflare confirm each secret was saved. (If you only have one computer, leave the
   other secret unset; that computer will show as offline.)

## 5. Build, test, deploy and sign in

1. Build the web app and server from `apps/ai/meshrouter`:

   ```bash
   cd apps/ai/meshrouter
   pnpm install --frozen-lockfile
   pnpm build
   ```

   You should see the build finish with no errors. Plain `pnpm build` works for both local use and the
   website.
2. Prepare the gate's files from `apps/ai/gate`:

   ```bash
   cd apps/ai/gate
   pnpm install --frozen-lockfile
   pnpm assets
   ```

   `pnpm assets` copies the web app, adds the `<meta name="meshrouter-gate" content="1">` tag to the
   served HTML pages, and builds the sign-in page. It fails if a page has no `<head>` or a file is
   over 25 MiB. You should see `assets ready`.
3. Run the gate tests:

   ```bash
   pnpm test
   ```

   You should see all tests pass.
4. Deploy the gate:

   ```bash
   pnpm exec wrangler deploy
   ```

   Write down the version id Cloudflare prints. You need it if you ever want to roll back.
5. Open your site in a browser (for example `https://meshrouter.example.com`).
   Click **Sign in with Google** and sign in with an email from `ALLOWED_EMAILS`.
   You should see MeshRouter open and show your connected computers as online.
6. Check that the site is ready for the new Mac and iPhone apps:

   ```bash
   apps/ai/ops/check-gate.sh https://meshrouter.example.com
   ```

   You should see `OK: https://meshrouter.example.com is ready for code sign-in.`

## 6. Optional: voice typing and saved chat list

### Voice typing

1. Make a Groq API key at `https://console.groq.com/keys`.
2. Run this script from the repo root in a Terminal window:

   ```bash
   python3 apps/ai/ops/set-voice-key.py
   ```

3. Paste the key when asked. Nothing shows while you paste.
   The script checks the key with Groq, saves it to this Mac's Keychain (`meshrouter.groq`), and
   saves it as the Worker secret `GROQ_API_KEY`. You should see `saved` and `Done.`

Without `GROQ_API_KEY`, voice typing shows as unavailable.

### Saved chat list (Firestore)

In a browser, MeshRouter can save a short list of your chats in Firestore so you still see them when
a computer is offline. Apps connected with a code do not have a Google user in the page, so this list
runs only in a browser.

This repo does not include a Firestore rules file. In Firebase, create rules for the
`ai_mesh_sessions` collection that allow read and write only when:

- `request.auth != null`
- `request.auth.token.email_verified == true`
- `request.auth.token.email` is one of your own email addresses

Each document in `ai_mesh_sessions` uses only these fields: `sessionId`, `title`, `status`,
`computer`, `provider`, `accountLabel`, `createdAt`, `updatedAt` and `summary`.

You should see the rules published in Firebase. Keep real email lists out of public commits.

## 7. Build and connect your apps

Build the Mac and iPhone apps from a Mac with Xcode. Set your own site address and your own
reverse-DNS app id (do not use `example.com` or `com.example.*`):

```bash
export MESHROUTER_GATE_URL=https://meshrouter.example.com
export MESHROUTER_APP_ID=com.example.meshrouter
```

1. **iPhone (with Apple Watch inside):** run `apps/ai/ops/install-iphone.sh`.
   A free Apple ID install stops opening after 7 days; run the script again to renew it. The script
   checks your website first and builds nothing if it is too old for the app.
2. **Mac app:** run `apps/ai/ops/check-gate.sh "$MESHROUTER_GATE_URL"`, then
   `apps/ai/meshrouter/apps/mac/release.sh --dry-run`. It needs no Apple account and puts your site's
   address in `apps/ai/meshrouter/apps/mac/build/release/MeshRouter.app`, for this Mac only
   (`build.sh` alone makes an app without a website address). See the
   [Mac app's README](../../apps/ai/meshrouter/apps/mac/README.md#build) and
   [`apple-release.md`](apple-release.md). The Mac app opens this Mac's own server with no
   website; use **View > Show All Computers** to reach your website.
3. Connect each device from your website in a browser:
   1. Open the account menu and choose **Devices**.
   2. Choose **Connect a device**. Sign in with Google again if asked.
      You should see a QR code and a copyable code starting with `MR-`. It works once for 5 minutes.
   3. On your iPhone, open MeshRouter and tap **Scan code** (or **Paste code**). On a Mac, click
      **Copy code** and paste it into the Mac app.
      Both screens should show the same 4-digit number.
   4. Only if the number matches your device, click **Connect** on the website.
      You should see `Approved`, and your device connects in a moment.

A connected device stays signed in for up to 30 days, or 14 days without use. A browser stays signed
in for up to 24 hours, or 8 hours without use. The Apple Watch follows its iPhone.

### See or end a local server session

On this Mac's own server (without the website), you can list and revoke sessions with the server CLI:

```bash
"$HOME/Library/Application Support/MeshRouter/runner/MeshRouter" \
  "$HOME/Library/Application Support/MeshRouter/runner/app/dist/bin.mjs" \
  auth session list \
  --base-dir "$HOME/Library/Application Support/MeshRouter/runner/t3"
```

To end one session, replace `list` with `revoke <session-id>`. For a server started with
`pnpm start`, run `node apps/server/dist/bin.mjs auth session list --base-dir ~/.t3` (or
`~/.meshrouter` if you set `T3CODE_HOME=~/.meshrouter`).

## 8. Lost or stolen device

### If a device is lost

1. Open your website in a browser.
2. Open the account menu and choose **Devices**.
3. Click **Remove** next to the lost device and confirm.

The device is signed out right away (along with its Apple Watch). It deletes its saved chats and
computers the next time it is online.

An iPhone keeps the Groq key you typed in its **Dictation** tab and its saved dictations: removing it
or signing it out does not delete them. If you don't get it back, also do step 3 below.

### If a device is stolen (or someone may have used it)

Removing the device is not enough: a connected device can use a terminal on your computers.

1. Open **Devices** on your website and choose **Sign out everywhere**.
   Every browser, phone, Mac app and Watch is signed out right away.
2. Make a new Groq API key and replace `GROQ_API_KEY`: run `python3 apps/ai/ops/set-voice-key.py`.
3. If it was an iPhone, delete the key you typed in its **Dictation** tab at
   <https://console.groq.com/keys>. Then type a new one in the **Dictation** tab on your own iPhone.
   Step 2 changes only the website's key. Nothing here can delete the dictations saved on the stolen
   iPhone.
4. Replace both computer tokens (`pc` and `mac`):
   - On each computer, run `auth session list` to find the old `gate` session id, then run
     `auth session revoke <session-id>`.
   - Issue a new token with `auth session issue --label gate --ttl 90d --token-only`.
   - From `apps/ai/gate`, save both with `pnpm exec wrangler secret put T3_TOKEN_PC` and
     `pnpm exec wrangler secret put T3_TOKEN_MAC`.
5. Look over both computers for unexpected files, running programs, or changed settings.
6. If a **browser** was stolen, also revoke that Google account's refresh tokens in Firebase
   Authentication, so it cannot keep reading the saved chat list in Firestore.

If you cannot sign in to the website at all, remove both tokens from Cloudflare first:
`pnpm exec wrangler secret delete T3_TOKEN_PC` and `pnpm exec wrangler secret delete T3_TOKEN_MAC`,
then revoke those sessions on both computers.
