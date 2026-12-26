# MeshRouter for Mac

A small app that shows https://meshrouter.example.com in its own window, with Google sign-in in the
system's sign-in sheet, the microphone for spoken prompts, and the usual Mac menus. Swift, AppKit,
SwiftUI and WebKit only. Needs macOS 15 or later on Apple silicon.

## Build

Needs Xcode in `/Applications`.

```sh
./build.sh          # build/MeshRouter.app
./build.sh debug    # also reads MESHROUTER_GATE_URL, for a test gate
./test.sh           # checks
```

A debug build against a local gate:

```sh
MESHROUTER_GATE_URL=http://127.0.0.1:8790 build/MeshRouter.app/Contents/MacOS/MeshRouter
```

## Install

Drag `build/MeshRouter.app` to Applications. To update, quit it, build again and replace it.

## First launch

1. Open MeshRouter and choose **Continue with Google**. macOS may ask to let MeshRouter use the
   site to sign in: choose **Continue**.
2. Sign in with an allowed account. The sheet closes and the app appears.
3. The first time you dictate, macOS asks for the microphone.

An app from `./build.sh` is signed only for this Mac (ad hoc). If it is copied to another Mac, macOS
blocks it until it is allowed in System Settings > Privacy & Security. After a rebuild, macOS may ask
for the microphone again. For other people's Macs, make a release.

## Release

`./release.sh` makes `build/release/MeshRouter-<version>.zip`, signed with a Developer ID and
notarized (checked by Apple), for other people to install. `./build.sh` stays the local build.

Once, on the Mac that makes releases:

1. Join the paid Apple Developer Program.
2. In Xcode > Settings > Accounts, sign in, choose **Manage Certificates** and add a **Developer ID
   Application** certificate. Only the account holder can. It goes into the login keychain.
3. Make an app-specific password at https://account.apple.com and save it in the keychain:

   ```sh
   xcrun notarytool store-credentials meshrouter
   ```

   It asks for each detail. Press Return at the first question to use an Apple ID. Do not put the
   password in the command: the shell would keep it in its history.

Never put the certificate, its key or the password in this repo. `release.sh` only uses their names:

- `MESHROUTER_NOTARY_PROFILE`: the profile saved in step 3, if it is not called `meshrouter`.
- `MESHROUTER_SIGN_IDENTITY`: the certificate's name, if the keychain has more than one Developer ID.

For each release:

1. Raise `CFBundleShortVersionString` and `CFBundleVersion` in `build.sh`.
2. Run `./release.sh` in a terminal. It asks before it sends anything to Apple. macOS may ask to let
   `codesign` use the key.
3. Try the zip on a Mac that has never had the app, then share it. It is the only file people need.

Anyone with the app can see the name and team ID on the certificate.

### Install or update a release

1. To update, quit MeshRouter first.
2. Download the zip, open it, and drag MeshRouter to Applications. To update, choose **Replace**.
3. Open it. The first time, macOS says it came from the internet and asks once: choose **Open**.

The app does not look for updates itself.

## Behaviour

- Closing the window leaves the app running. Click the Dock icon to get it back.
- Links to other sites open in your default browser.
- The page gets each keyboard shortcut first. The menus get what it leaves.
- The session cookie is kept only in the web view's store. It ends as it does in a browser.
- Threads cannot be moved into their own window: there is one window.
- Sign-in is the phone app's, so the page has no Google (Firebase) user of its own. The web app's
  saved-sessions sync, which reads Firestore as that user, does not run here.
