# Put MeshRouter on your iPhone and Apple Watch

For your own iPhone and Watch, with a free Apple ID. No App Store, no paid developer account.
It takes about 15 minutes of your time and 10 to 20 minutes of waiting.

## Before you start, once

1. **Use a Mac with Xcode 26 or later.** Get it from the App Store, open it once and accept its
   licence. When it asks, also get the iOS and watchOS parts (Xcode > Settings > Components). You need
   about 20 GB of free disk space, an iPhone with iOS 18 or later and, for the Watch app, watchOS 10 or
   later.
2. **Get the code and tools.** Install [Homebrew](https://brew.sh) and
   [nvm](https://github.com/nvm-sh/nvm), a tool that installs Node. You need nvm even if you already
   have Node: the install command only looks for nvm's copy. Then open a new Terminal window and run
   these (skip `git clone` if you have the code already):

   ```sh
   git clone https://github.com/yuvanshankar30/Mesh-Router.git
   cd Mesh-Router/apps/ai/meshrouter
   nvm install 26.15.1
   npm install -g pnpm@12.26.0
   pnpm install
   brew install cocoapods
   cd ../../..
   ```

3. **Sign in to Xcode.** Xcode > Settings > Apple Accounts > **+** > Apple Account. You see your
   name with "Personal Team". Type your Apple password only in that Xcode window. The command below
   never asks for it.
4. **Connect the iPhone** to the Mac with a cable. Unlock it, tap **Trust** and type its passcode.
5. **Turn on Developer Mode on the iPhone.** Settings > Privacy & Security > Developer Mode > on >
   Restart. After the restart, unlock it and tap **Enable**. No such line in Settings? On the Mac, open
   Xcode > Open Developer Tool > Device Hub, click your iPhone, then **Pair**, and look again.
6. **Do the same on the Watch.** Wear it, unlock it and keep it near the iPhone. In Device Hub, click
   **+** > **Pair Nearby Device**, choose Apple Watch and follow the steps. Tap **Trust** on the Watch
   if it asks. Then on the Watch: Settings > Privacy & Security > Developer Mode > on > Restart, and
   **Turn On** after the restart.
7. **A website is optional.** The iPhone app connects straight to your computers. With
   [your own website](web-app.md) it also reaches them through it, and the command below checks that
   it is new enough. You don't sign in to Google on the iPhone. The Watch app needs no website either.

## Install

1. Open Terminal and go to the `Mesh-Router` folder.
2. Run this one command, with your own app id and site:

   ```sh
   MESHROUTER_APP_ID=com.yourname.meshrouter MESHROUTER_GATE_URL=https://meshrouter.example.com apps/ai/ops/install-iphone.sh
   ```

   No website? Leave `MESHROUTER_GATE_URL` out. The iPhone and Watch apps then connect to the computers
   you add on the iPhone. Did you install with a website before? That one is remembered, so write
   `MESHROUTER_GATE_URL=` with nothing after it, once.

   If this copy has your website's `apps/ai/settings.json`, both values come from there: run only
   `apps/ai/ops/install-iphone.sh`.

   If you had the app before, use the **same app id and the same Apple ID**. Your chats and sign-in
   then stay.
3. You see a list. **ok** is good. **MISSING** says what to do: do it and run the same command again.
4. macOS may ask if it can use a signing key. Type the password of your **Mac** and click
   **Always Allow**. It can ask more than once.
5. Wait for "Installed on the iPhone". Keep the iPhone unlocked near the end.
6. The first time, the iPhone says that the developer is not trusted. On the iPhone: Settings >
   General > VPN & Device Management > your Apple ID > **Trust**. Then press Return in Terminal.
7. If the Watch app is not there by itself: open the Watch app on the iPhone, scroll down to
   MeshRouter and tap **Install**.

## Set it up

1. **Connect.** Without a website: open MeshRouter on the iPhone, tap **Add a computer**, then on the
   computer open MeshRouter, choose **Connect a phone** and scan the code. With a website: tap **Scan
   website code**. On your computer, open your site, then the account menu > **Devices** > **Connect a
   device**. Scan the code you see there. Check that both screens show the same 4-digit number, then
   click **Connect** on the website. You can do both: a computer you added yourself stays yours, also
   when the website lists it. Removing the phone on the website does not remove that direct
   connection; remove it on the computer.
   The Watch gets the computers you added from the iPhone: open MeshRouter on the Watch with the iPhone
   near. It talks to each computer itself, so it has to be able to reach that computer's address.
2. **Groq key.** Groq is a service that turns your speech into text. Make a key at
   <https://console.groq.com/keys> (the free plan is fine). In MeshRouter open **Dictation**, paste it
   and allow the microphone. Without a key, the app's microphone still works, with your website's voice typing
   or Apple's built-in dictation (iOS 26 or later); the keyboard needs the key or the speech model on the iPhone.
3. **Keyboard.** Settings > Apps > MeshRouter > Keyboards. Turn on **MeshRouter**, then **Allow Full
   Access**. iOS warns that such a keyboard can see what you type. It needs this for the internet and
   your key.
4. **Try it.** In any app, hold the globe key and choose **MeshRouter**. Dictating in this keyboard
   needs iOS 26 or later. More in [Voice input](../../apps/ai/meshrouter/docs/user/voice-input.md).

## After 7 days

Apple lets a free app open for 7 days. Then it stops opening. Connect the iPhone and run:

```sh
apps/ai/ops/install-iphone.sh
```

It remembers your app id and site. Nothing is lost: chats, sign-in, key and settings stay. You can do
it earlier too, and the 7 days start again. Leave out `MESHROUTER_KEEP_PROJECT=1` here: renewing with a
kept project has not been tried. **Don't delete the app from the iPhone**: that does delete
its data.

## What a free Apple ID can't do

| | |
|---|---|
| Works | The app, the keyboard, the Watch app, dictation, recording in the background, camera |
| Left out | Push notifications, widgets, and MeshRouter in the share sheet |

Apple's limits for a free account ([memberships](https://developer.apple.com/support/compare-memberships/)):
10 app ids (this app uses 3), 3 devices, 3 apps on each device, 7 days. Which features a free account
can sign: [Apple's list](https://developer.apple.com/help/account/reference/supported-capabilities-ios/),
column "Apple Developer". Read on 27 December 2026.

## If something goes wrong

- Run the same command again after each fix. To only see the list, add `check` at the end.
- "belongs to another Apple ID or team": sign in to Xcode with the Apple ID you used before.
- To build and sign now and connect the iPhone later, add `build` at the end. Soon after, run the command
  with `MESHROUTER_KEEP_PROJECT=1` in front and without `build`.
- To try the build without an iPhone or Apple ID, add `rehearse` at the end.
- The full text of the last run is in `~/Library/Caches/MeshRouter-iphone/build.log`. You can delete
  that folder to free disk space; the next build is then slower.
