# Set up your own website

A website is optional. It lets you reach your computers from any browser, anywhere. You don't need it to use
MeshRouter on one computer, for the Mac app with that Mac's own server, to
[connect a phone](meshrouter-setup.md#connect-a-phone) straight to a computer, or for the Apple Watch app.

How it fits together:

- **The gate** is a small program on Cloudflare (a Worker). It shows the sign-in page, serves the web app
  and passes requests on to your computers.
- **Google sign-in** protects the website. Only you, and any email you add, can get in. The Mac, iPhone and
  Watch apps never ask for Google: you connect them with a one-time code from the website.
- **A tunnel** links each computer to Cloudflare from the inside, so you don't open a port to the internet.

This guide uses only example values like `meshrouter.example.com` and `you@example.com`. Replace them
with your own, and keep your real values out of public commits.

## 1. What you need

- A Cloudflare account with your own domain (for example `example.com`). You should see the domain in
  the Cloudflare dashboard.
- A Firebase project for Google sign-in. Step 2 makes it. Firebase is Google's service for app sign-in.
- One or more computers to run your agents: Mac, Linux or Windows. This guide calls them `mac`, `linux` and
  `pc`; you choose the names. The Linux scripts have not been run on a real computer yet.
- On the computer you set this up from: this repo, Node 26.15.1 and pnpm 12.26.0
  ([how to get them](meshrouter-setup.md#run-it)).

With only a Windows PC: run `check-gate.sh` in step 5 in Git Bash, which comes with Git (not tested).
Voice typing has its own note in step 6, and section 7 needs a Mac.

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

## 3. Put your values in one file

1. Copy `apps/ai/settings.example.json` to `apps/ai/settings.json`. Git ignores that file, so your real
   values stay out of commits.
2. Fill it in:
   - `origin`: your full site address with `https://` and no slash at the end (for example
     `https://meshrouter.example.com`).
   - `workerName`: a name for the Cloudflare Worker.
   - `people`: you, with a short id and your own email addresses (for example `you@example.com`).
     > **Important:** Every email here has full power over that person's computers and devices. To add
     > someone else, read [People](../../apps/ai/gate/README.md#people) first.
   - `firebase`: the four values from step 2.
   - `computers`: one entry for each computer, with the name you want to see and, as `owner`, the id of the
     person it belongs to. Leave `vpcServiceId` for step 4, and remove a computer you don't have.
   - `appBundleId`: your own reverse-DNS app id, for the iPhone and Mac apps.

An older file with `allowedEmails` in place of `people` still works: it means one person who owns every
computer. The commands below stop and say what is wrong while a value is missing. You get each `vpcServiceId` in step 4.

## 4. Connect each computer

Do this once for each computer. The names and ports are:

| Computer | Tunnel name in this guide | Port | Name in `settings.json` |
|---|---|---|---|
| Mac | `meshrouter-mac` | `47821` | `mac` |
| Linux | `meshrouter-linux` | `47821` | `linux` |
| Windows PC | `meshrouter-pc` | `47820` | `pc` |

A Linux computer also needs `cloudflared` 2025.7.0 or newer
([downloads](https://developers.cloudflare.com/tunnel/downloads/)).

Cloudflare calls the private link from a Worker to a computer a
[Workers VPC service](https://developers.cloudflare.com/workers-vpc/get-started/). It is in beta, so its
pages and commands can change.

1. **Sign in to Cloudflare from the terminal.** From the root of the repo:

   ```bash
   cd apps/ai/gate
   pnpm install --frozen-lockfile
   pnpm exec wrangler login
   ```

   Your browser opens. Allow the access. `wrangler` is Cloudflare's own command-line tool.
2. **Make the tunnel.** In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Networking >
   Tunnels**, choose **Create a tunnel** and give it the name from the table. Cloudflare then shows an
   install command. Don't run it: MeshRouter's scripts start the tunnel for you.
3. **Copy the tunnel token.** Open the tunnel and find **Tunnel token** on its **Overview** tab. This token
   is a password for the tunnel. The next step asks for it.
4. **Set up the server and the tunnel on that computer.** For a Mac, run
   `apps/ai/ops/mac/meshrouter.sh install --website` from the root of the repo. For Linux, run
   `apps/ai/ops/linux/meshrouter.sh install --website`. For Windows, run the
   [install command](../../apps/ai/ops/README.md#install-and-update). Paste the token when it asks.
   Both are safe to run again if MeshRouter is already installed.
   You should then see the tunnel as **Healthy** in the dashboard. If it doesn't, check that your
   network allows outgoing UDP on port 7844.
5. **Find the tunnel's id.** Back in `apps/ai/gate`:

   ```bash
   pnpm exec wrangler tunnel list
   ```

6. **Make the private link.** Put the id in place of `TUNNEL_ID`. For the Mac:

   ```bash
   pnpm exec wrangler vpc service create meshrouter-mac --type http --tunnel-id TUNNEL_ID --ipv4 127.0.0.1 --http-port 47821
   ```

   For Linux, the same line with `meshrouter-linux` in place of `meshrouter-mac`.

   For the Windows PC:

   ```bash
   pnpm exec wrangler vpc service create meshrouter-pc --type http --tunnel-id TUNNEL_ID --ipv4 127.0.0.1 --http-port 47820
   ```

   You should see `Created VPC service:` and an id. `pnpm exec wrangler vpc service list` shows it again.
7. **Copy that service id** into `apps/ai/settings.json`, as that computer's `vpcServiceId`. Then check the
   file from `apps/ai/gate`:

   ```bash
   pnpm settings
   ```

   You should see `Wrangler config is ready.` with the names of the secrets the next step needs.

## 5. Build, deploy and sign in

Each block starts from the root of the repo.

1. Install the packages of the app:

   ```bash
   cd apps/ai/meshrouter
   pnpm install --frozen-lockfile
   ```

2. Build, test and deploy:

   ```bash
   cd apps/ai/gate
   pnpm release
   ```

   It checks your settings, builds the web app and the sign-in page, runs the gate's tests and then
   deploys. It stops before the deploy when any of them fails. Write down the version id Cloudflare
   prints. You need it if you ever want to [go back](production.md#6-undo).
3. On each computer, make a token that lets the gate in and save it as a secret of the gate. One command
   does both. The computer needs your `apps/ai/settings.json` and a Cloudflare sign-in first: in
   `apps/ai/gate`, run `pnpm install --frozen-lockfile`, `pnpm settings` and `pnpm exec wrangler login`.
   Then on the Mac:

   ```bash
   apps/ai/ops/mac/meshrouter.sh renew
   ```

   On Linux:

   ```bash
   apps/ai/ops/linux/meshrouter.sh renew
   ```

   On the Windows PC, in an administrator PowerShell:

   ```powershell
   powershell -ExecutionPolicy Bypass -File apps\ai\ops\windows\meshrouter.ps1 renew
   ```

   The token works for 90 days. Then run `renew` again: see [the two tokens](../../apps/ai/ops/README.md#the-two-tokens).
4. Open your site in a browser (for example `https://meshrouter.example.com`). Choose **Sign in with
   Google** and use an email from `people`. You should see MeshRouter, with your computers online.
5. Check that the site is ready for the Mac and iPhone apps:

   ```bash
   apps/ai/ops/check-gate.sh https://meshrouter.example.com
   ```

   You should see `OK: https://meshrouter.example.com is ready for code sign-in.`

To update the site later, update the server on [each computer](../../apps/ai/ops/README.md#install-and-update)
first. Then get the new source and do 1 and 2 again. Your values stay in `apps/ai/settings.json`. If your site is
older than that file, read [Upgrade an existing Worker](../../apps/ai/gate/README.md#upgrade-an-existing-worker) first.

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

The script needs a Mac. On Windows, run `pnpm exec wrangler secret put GROQ_API_KEY` in `apps/ai/gate`
and paste the key when asked.

Without `GROQ_API_KEY`, voice typing shows as unavailable. The iPhone app's microphone comes here only when
neither [the speech model nor your own Groq key](../../apps/ai/meshrouter/docs/user/voice-input.md#which-speech-to-text-the-apps-microphone-uses) is chosen on the phone. If this site has no key, or you are signed out, the phone
uses Apple's built-in dictation (iOS 26 or later).

### Saved chat list

The gate keeps a short list of your chats, so you still see them when a computer is offline. There is
nothing to set up. Each person sees only their own.

Older versions kept this list in Firestore. Once your site runs a version that keeps it in the gate, delete the
`ai_mesh_sessions` collection in Firebase and let your Firestore rules refuse everything.

The list has each chat's title, a one-line summary, its status, computer, AI provider, account name and times, never
its messages. The gate keeps up to 5,000 chats per person and the apps show the newest 1,000. It fills again while the
website or Mac app is open and a computer is connected. When someone else signs in, the apps first clear the chats
and drafts they had saved.

A browser, the Mac app and the Watch also clear them when your own sign-in ends, so send or copy unsent text first.
The iPhone keeps yours if your sign-in only ran out and you connect it again with the same Google account.

## 7. Build and connect your apps

You need a Mac with Xcode. The builds take your site address and app id from `apps/ai/settings.json` (not
`example.com` or `com.example.*`).

1. **iPhone and Apple Watch:** follow [Put MeshRouter on your iPhone and Apple Watch](install-iphone.md).
2. **Mac app:** run this from the root of the repo:

   ```bash
   apps/ai/meshrouter/apps/mac/release.sh --dry-run
   ```

   It needs no Apple account. The app is then in
   `apps/ai/meshrouter/apps/mac/build/release/MeshRouter.app`, for this Mac only. It opens this Mac's own
   server; use **View > Show All Computers** to reach your website. More in the
   [Mac app's README](../../apps/ai/meshrouter/apps/mac/README.md#install).
3. Connect each device from your website in a browser. In the Mac app, choose **View > Show All
   Computers** first. Once you are signed in there, **MeshRouter > Connect a Phone…** opens your
   website for you (if the browser asks you to sign in, sign in and then follow the steps below):
   1. Open the account menu and choose **Devices**.
   2. Choose **Connect a device**. Sign in with Google again if asked.
      You should see a QR code and a copyable code starting with `MR-`. It works once for 5 minutes.
   3. On your iPhone, open MeshRouter and tap **Scan website code** (or **Paste website code**). On a Mac,
      click **Copy code** and paste it into the Mac app.
      Both screens should show the same 4-digit number.
   4. Only if the number matches your device, click **Connect** on the website.
      You should see `Approved`, and your device connects in a moment.

A connected device stays signed in for up to 30 days, or 14 days without use. A browser stays signed
in for up to 24 hours, or 8 hours without use. The Apple Watch follows its iPhone.

To see or end sessions on a computer's own server, see [the Mac steps](../../apps/ai/ops/README.md#mac-mac) or
[the setup guide](meshrouter-setup.md#run-it). On Linux, use the Mac steps with the program and data in
`~/.local/share/meshrouter/runner`.

## 8. Lost or stolen device

### If a device is lost

1. Open your website in a browser.
2. Open the account menu and choose **Devices**.
3. Click **Remove** next to the lost device and confirm.

The device is signed out right away (along with its Apple Watch). It deletes its saved chats and
computers from the website the next time it is online.

This does not end a connection the device made straight to a computer. End that on each computer: open the
account menu, choose **Connect a phone** and click **Remove** next to the device under **Connected devices**.
Its Apple Watch is signed out there too. If an **Apple Watch** of that iPhone is still listed, remove it as well: a key
made by an older version stays until you do.

An iPhone keeps the Groq key you typed in its **Dictation** tab and its saved dictations: removing it
or signing it out does not delete them. If you don't get it back, also do step 3 below.

### If a device is stolen (or someone may have used it)

Removing the device is not enough: a connected device can use a terminal on your computers.

1. Open **Devices** on your website and choose **Sign out everywhere**.
   Every browser, phone, Mac app and Watch of yours is signed out right away. Other people on your site stay signed in.
2. Make a new Groq API key and replace `GROQ_API_KEY`: run `python3 apps/ai/ops/set-voice-key.py`.
3. If it was an iPhone, delete the key you typed in its **Dictation** tab at
   <https://console.groq.com/keys>. Then type a new one in the **Dictation** tab on your own iPhone.
   Step 2 changes only the website's key. Nothing here can delete the dictations saved on the stolen
   iPhone.
4. Replace every computer's token (such as `pc`, `mac` and `linux`):
   - On each computer, run `renew` as in [step 5](#5-build-deploy-and-sign-in), part 3. Open that computer on
     your site while `renew` waits: the old token ends once the site uses the new one.
   - Run `status` in place of `renew` to see that the old one is gone.
5. Look over both computers for unexpected files, running programs, or changed settings.
6. If a **browser** was stolen and you still have the old saved chat list in Firestore, also revoke that Google
   account's refresh tokens in Firebase Authentication, so it cannot keep reading that list.

If you cannot sign in to the website at all, remove the tokens from Cloudflare first: run
`pnpm exec wrangler secret delete NAME` for each of `MESH_TOKEN_PC`, `MESH_TOKEN_MAC` and `MESH_TOKEN_LINUX` that
you have, then revoke those sessions on the computers.
