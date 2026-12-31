# Answers to Apple's data questions

For App Store Connect, App Privacy. Definitions: [Apple's privacy details](https://developer.apple.com/app-store/app-privacy-details/).
"Collect" there means sending data off the device so that you or a partner can keep it longer than the request needs.

**Do you collect data?** Yes. **Is any data used for tracking?** No.

These answers hold as long as nobody sets an address for usage reports on a computer (see the last section).

## Declare these

All are **linked to the user**, used only for **App Functionality**, and **not used for tracking**.

| Apple data type | Why | Proof |
|---|---|---|
| Name | Google sign-in on the website creates a Firebase user with a profile. The app itself has no Google sign-in | [signin.ts](../../apps/ai/gate/src/signin/signin.ts) |
| Email Address | Checked against the allow list and saved with the session | [gate.ts](../../apps/ai/gate/src/gate.ts), [config.ts](../../apps/ai/gate/src/config.ts) |
| User ID | The Firebase account ID, from the website's sign-in | [signin.ts](../../apps/ai/gate/src/signin/signin.ts) |
| Other Data Types | The device's model name (such as iPhone 17 Pro), when it was connected and when it was last used, shown in **Devices** | [gate.ts](../../apps/ai/gate/src/gate.ts), [WelcomeRouteScreen.tsx](../../apps/ai/meshrouter/apps/mobile/src/features/connection/WelcomeRouteScreen.tsx) |
| Audio Data | Recordings go to Groq, which [may log them up to 30 days](https://console.groq.com/docs/your-data) | [voice.ts](../../apps/ai/gate/src/voice.ts), [gateTranscriber.ts](../../apps/ai/meshrouter/apps/mobile/src/features/voice-input/gateTranscriber.ts), [watch Gate.swift](../../apps/ai/meshrouter/apps/watch/Sources/Gate.swift) |
| Other User Content | Prompts and chats reach AI providers, which keep them under their terms; the web app saves chat titles | [proxy.ts](../../apps/ai/gate/src/proxy.ts), [watch.ts](../../apps/ai/gate/src/watch.ts), [sync.ts](../../apps/ai/meshrouter/apps/web/src/gate/savedSessions/sync.ts) |
| Photos or Videos | Attachments go the same way as prompts | [ComposerAttachmentButton.tsx](../../apps/ai/meshrouter/apps/mobile/src/features/threads/ComposerAttachmentButton.tsx), [proxy.ts](../../apps/ai/gate/src/proxy.ts) |

The last two are the cautious answer. The AI accounts are the user's own, and Apple's text does not say clearly
whether that counts. If Groq zero data retention is on, Audio Data may not need declaring.

## Answer "not collected" for these

| Apple data type | Why not | Proof |
|---|---|---|
| Crash Data, Performance Data, Other Diagnostic Data | No relay address is built in, so crash sending is off. The crash tool's own address is `observe.invalid` | [app.config.ts](../../apps/ai/meshrouter/apps/mobile/app.config.ts), [observe.ts](../../apps/ai/meshrouter/apps/mobile/src/features/observability/observe.ts) |
| Product Interaction, Other Usage Data | The phone app has no traces address. Usage events come only from the computer server, which sends none (see the last section) | [app.config.ts](../../apps/ai/meshrouter/apps/mobile/app.config.ts) |
| Device ID | The phone gives your computer a hashed random ID. It leaves the computer only if usage reports are set up there. No push token is registered | [remote.ts](../../apps/ai/meshrouter/packages/client-runtime/src/authorization/remote.ts), [remoteRegistration.ts](../../apps/ai/meshrouter/apps/mobile/src/features/agent-awareness/remoteRegistration.ts) |
| Location, Contacts, Health, Financial, Purchases, Browsing and Search History | No code for them was found in the gate. The whole phone app was not audited for these | [gate core.ts](../../apps/ai/gate/src/core.ts) |

The gate's own logs keep error names only, and request logging is off
([Worker configuration generator](../../apps/ai/gate/scripts/settings.mjs), [core.ts](../../apps/ai/gate/src/core.ts)).

## Websites the apps load from

The phone, web and Mac apps load some things straight from other websites, so those sites see the user's IP address:
icons of sites an agent visited ([favicon.ts](../../apps/ai/meshrouter/packages/shared/src/favicon.ts)), pictures and videos
in agent answers ([useMarkdownImageSource.ts](../../apps/ai/meshrouter/apps/mobile/src/native/useMarkdownImageSource.ts)),
content in pages an agent made, pictures and videos in pull requests, issues, comments and project files, which can come from any
website their writer chose ([pullRequestMediaSource.ts](../../apps/ai/meshrouter/apps/mobile/src/features/pull-requests/pullRequestMediaSource.ts),
[FileMarkdownPreview.tsx](../../apps/ai/meshrouter/apps/mobile/src/features/files/FileMarkdownPreview.tsx)), and profile pictures of people on pull requests and issues, from GitHub or the code
site in use ([PullRequestPresentation.tsx](../../apps/ai/meshrouter/apps/mobile/src/features/pull-requests/PullRequestPresentation.tsx)). The web and Mac apps also get link icons from Google. The
[privacy policy](privacy-policy.md) says this. Nothing extra is declared above, on the view that these are ordinary
requests to show content and not data we or a partner keep. That is a judgement, so check it.

## Check this before you submit

**The computer server sends no usage reports.** The level starts at `off`
([settings.ts](../../apps/ai/meshrouter/packages/contracts/src/settings.ts)), and no address to send to is built in
([AnalyticsService.ts](../../apps/ai/meshrouter/apps/server/src/telemetry/AnalyticsService.ts),
[what it says](../../apps/ai/meshrouter/docs/user/telemetry.md)). Without an address the level stays off, whatever
is saved.

Only someone who runs their own report service and sets `MESHROUTER_TELEMETRY_HOST` on a computer can turn reports on.
If you do that on any computer, also declare Device ID, Product Interaction and Other Diagnostic Data.
