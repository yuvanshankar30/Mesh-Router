# MeshRouter for Mac

A small app that shows MeshRouter in its own window with the usual Mac menus: your website, or the
server on this Mac. Swift, AppKit, SwiftUI and WebKit only. Needs macOS 15 or later on Apple silicon.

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

Drag `build/MeshRouter.app` to Applications.

To update, build again and replace it, open or not. An open app starts the new copy by itself. Move
the old copy away and the new one in: writing into the open app's own files breaks its signature,
and macOS may then end it.

```sh
ditto build/MeshRouter.app /Applications/.MeshRouter.new.app
mv /Applications/MeshRouter.app /Applications/.MeshRouter.old.app
mv /Applications/.MeshRouter.new.app /Applications/MeshRouter.app
defaults read com.example.meshrouter.mac runningBuild   # the build that is running
```

Delete the old copy once the new build runs. An app from before this feature has no `runningBuild`:
quit it and open the new one.

## What opens

The first that fits, on launch and whenever the website signs the app out:

1. The MeshRouter server running on this Mac, if the app showed this Mac last.
2. Your website, if it knows this app.
3. The server on this Mac. It needs no sign-in and no internet.
4. **Connect to your website**, if the website answers but does not know this app. On the website,
   open **Devices**, choose **Connect a device**, copy the code, then choose **Paste code** here.
   If the app showed this Mac last, it waits for this Mac's server instead of asking for a code.

**View > Show All Computers**, **Show This Mac Only** and **Open Website in Browser** switch by hand.
A build without a website address opens only this Mac's server.

**MeshRouter > Connect a Phone…** on this Mac's own page shows a code for your phone to scan. No
website is needed. For the phone to reach this Mac, see [the install scripts](../../../ops/README.md#phones-on-your-network).
On your website it opens the connect page in the browser, where you make the one-time code for an
iPhone or another Mac: the website lets only a browser you signed in to do that. With no page open it
says to start MeshRouter on this Mac first.

The Dock icon shows how many chats need you: ones waiting for an answer or an approval, and failed
ones you have not opened. It counts the chats of the page in the window.

To get into this Mac's server the app runs the server's own `auth pairing create`. To see and end
such a session, use the server's `auth session list` and `auth session revoke`.

The app is signed only for this Mac (ad hoc). If it is copied to another Mac, macOS blocks it until
it is allowed in System Settings > Privacy & Security.

## Release

`./release.sh` makes a notarized zip that other Macs open, pointed at your own site. It needs a
paid Apple Developer Program membership. `./release.sh --dry-run` needs none. See
[the release guide](../../../../../docs/guides/apple-release.md).

## Behaviour

- Each build has its own number, the time it was made. When the app on disk has another one, the app
  restarts into it while it is in the background or nobody has used the Mac for a minute, and the
  page says nothing would be lost. Otherwise the page shows **Restart now**, and the menu has
  **Restart to Update**. It never starts a copy with a broken signature or another bundle id, and
  restarts by itself only once per build (`Sources/Updater.swift`).
- Closing the window leaves the app running. Click the Dock icon to get it back.
- Links to other sites open in your default browser. Email and editor links open in their app.
- The page gets each keyboard shortcut first. The menus get what it leaves.
- The session cookies are kept only in the web view's store.
- The website's sign-in pages open in your default browser.
- The microphone is for the page in the window only, on your website or on this Mac. Never the camera.
- Threads cannot be moved into their own window: there is one window.
- A connected app uses its gate session to read and save the chat list. It needs no separate
  Google sign-in.
