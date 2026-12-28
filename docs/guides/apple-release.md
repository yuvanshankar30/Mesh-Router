# Apple apps (local builds only)

Nothing goes on the App Store or TestFlight, and there is no paid Apple Developer account. Build and
install from a Mac with Xcode using a free Apple ID (Apple devices only; no Android app):

- **Mac app:** run `apps/ai/meshrouter/apps/mac/build.sh` (ad-hoc signed for that Mac; it opens only this
  Mac's own server). To reach your site too, set `MESHROUTER_GATE_URL` and run `release.sh --dry-run`. See
  [apps/ai/meshrouter/apps/mac/README.md](../../apps/ai/meshrouter/apps/mac/README.md#build).
- **iPhone app, with the Apple Watch app inside:** run `apps/ai/ops/install-iphone.sh` from a Mac with
  Xcode. A free Apple ID install stops working after 7 days; run the script again to renew it. Widgets,
  sharing and push do not work with a free Apple ID
  ([memberships](https://developer.apple.com/support/compare-memberships/)).

Your site (the gate) has its own costs, which are not covered here.

> The sections below (Developer ID, notarization and TestFlight) need a paid Apple Developer Program
> membership and are **not planned**. They are kept only as reference.

## Mac app

1. Make a **Developer ID Application** certificate. Only the Account Holder can
   ([steps](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)).
   Install it in the keychain of the Mac you build on.
2. Make an app-specific password at [account.apple.com](https://account.apple.com)
   ([steps](https://support.apple.com/en-us/102654)).
3. Save it in the keychain under a name you choose. The command asks for the password:

   ```sh
   xcrun notarytool store-credentials NAME --apple-id YOUR_APPLE_ID --team-id YOUR_TEAM
   ```

4. Try the build first. This needs no Apple account:

   ```sh
   apps/ai/meshrouter/apps/mac/release.sh --dry-run
   ```

5. Release:

   ```sh
   export MESHROUTER_GATE_URL=https://meshrouter.example.com   # your site
   export MESHROUTER_APP_ID=com.example.meshrouter             # optional: your app id
   export MESHROUTER_SIGN_IDENTITY="..."   # security find-identity -v -p codesigning
   export MESHROUTER_NOTARY_PROFILE=NAME
   apps/ai/meshrouter/apps/mac/release.sh
   ```

   The zip is `apps/ai/meshrouter/apps/mac/build/release/MeshRouter.zip`.

6. Open it on another Mac, connect it with a code from **Devices** on your website (or let it open
   this Mac's own server), and dictate once to see that the microphone works.

The script signs with the [hardened runtime](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
and one entitlement, for the microphone. The app is not sandboxed, so the network needs none.

## iPhone and Watch: TestFlight

1. Choose your app id, such as `com.yourname.meshrouter`. It cannot change later.
2. In [App Store Connect](https://appstoreconnect.apple.com), [add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/):
   platform iOS, a name no other app uses, a language, your app id and any SKU. If the app id is not
   in the list, register it first under developer.apple.com/account > Identifiers.
3. Set your values and see what is missing:

   ```sh
   export MESHROUTER_APP_ID=com.example.meshrouter             # your app id
   export MESHROUTER_GATE_URL=https://meshrouter.example.com   # your site
   export MESHROUTER_TEAM=YOURTEAMID
   apps/ai/ops/testflight.sh check
   ```

4. Build the archive, then upload it. Upload asks you to type `yes`.

   ```sh
   apps/ai/ops/testflight.sh archive
   apps/ai/ops/testflight.sh upload
   ```

   The build number is the UTC time, so each archive is higher than the last. For a new version,
   change `version` in `apps/ai/meshrouter/apps/mobile/app.config.ts`.

5. In App Store Connect > TestFlight, wait for the build, then add testers.
   - [Internal testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/):
     up to 100 people who are users of your App Store Connect account.
   - [External testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview):
     up to 10,000. The first build needs Apple's review. The app opens only with a code from your
     website, so give the reviewer a website account that can make one.
   - A build can be tested for 90 days. Upload a new one before then.
6. Install the TestFlight app on the iPhone and accept the invitation. The watch app comes with it.

### Questions Apple may ask

- **Encryption.** The apps declare no
  [non-exempt encryption](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations).
  You are the one responsible for that answer. If you add your own encryption, change it. France has
  [its own rules](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/).
- **Network security.** The iPhone app allows plain HTTP (`NSAllowsArbitraryLoads`) so that it can
  reach servers on your own network. A reviewer may ask why.

## Not covered: the App Store

A public App Store release also needs screenshots (iPhone, iPad and Watch), a privacy policy and the
[App Privacy answers](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/),
an age rating and a full review. Check [upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)
before you upload.
