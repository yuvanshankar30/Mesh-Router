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

The app is signed only for this Mac (ad hoc). If it is copied to another Mac, macOS blocks it until
it is allowed in System Settings > Privacy & Security. After a rebuild, macOS may ask for the
microphone again.

## Behaviour

- Closing the window leaves the app running. Click the Dock icon to get it back.
- Links to other sites open in your default browser.
- The page gets each keyboard shortcut first. The menus get what it leaves.
- The session cookie is kept only in the web view's store. It ends as it does in a browser.
- Threads cannot be moved into their own window: there is one window.
- Sign-in is the phone app's, so the page has no Google (Firebase) user of its own. The web app's
  saved-sessions sync, which reads Firestore as that user, does not run here.
