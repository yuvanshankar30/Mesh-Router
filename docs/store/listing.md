# App Store listing

Ready to paste into App Store Connect. Fill every `[BLANK]` first.

Limits, from Apple: [name and subtitle](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information)
(30 characters each), [description and keywords](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)
(description 4000 characters, keywords 100 bytes, promotional text 170 characters).

## Name (10 of 30)

```text
MeshRouter
```

Whether the name is free in the App Store was not checked.

## Subtitle (28 of 30)

```text
Run agents on your computers
```

## Promotional text (128 of 170)

```text
Start a task by voice or text, watch it work, and check in from your iPhone or Apple Watch. The work runs on your own computers.
```

## Keywords (94 of 100 bytes)

```text
coding,agent,ai,developer,terminal,remote,code,voice,programming,git,assistant,watch,dictation
```

## Description (1320 of 4000)

```text
MeshRouter lets you direct AI coding agents that run on your own computers.

Send a task from your iPhone or Apple Watch. The agent works on your computer, with your files, your tools and your AI account. You follow along and answer when it needs you.

WHAT YOU CAN DO
• Start new chats and reply to old ones
• Speak your prompt and check the words before you send
• Watch answers appear as they are written
• Stop a run
• Switch between your computers
• Choose the project, account and model
• On the watch: list chats, read answers, send and stop

WHAT YOU NEED
This app does not work on its own. You need:
• A computer that stays on, running the MeshRouter server
• At least one AI coding tool installed on that computer, with your own account or API key

Connect the app to your computer on your own network or over Tailscale. Your own website is optional: it reaches your computers from anywhere.

Setting these up takes technical knowledge. AI accounts are sold separately by their providers.

VOICE TYPING
Speak in the app, or in other apps with the MeshRouter keyboard. Newer iPhones can turn speech into text on the iPhone itself. With your own key for a speech-to-text service, or your own website, recordings are sent to that service.

MeshRouter is open source and is not made or endorsed by any AI provider.
```

## Other fields

| Field | Value |
|---|---|
| Category | Developer Tools |
| Support URL | `[BLANK: support page with a way to contact you]` |
| Privacy policy URL | `[BLANK: where you publish privacy-policy.md]` |
| Copyright | `[BLANK: year and legal owner]` |
| Demo sign-in for review | `[BLANK: see below]` |

## Likely review problems

Fix or answer these before you submit. Source: [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/).

1. **Reviewers cannot connect (2.1).** The app shows nothing until it is connected to a computer that runs MeshRouter,
   with a one-time code from that computer or from your website. A code lasts 5 minutes. Apple needs a computer that
   is on and that it can reach, with a way to make codes, or a demo mode approved in advance.
2. **Sign-in is on your website, not in the app (4.8).** The app has no Google or other third-party sign-in: it
   connects with a code. The website does use Google. Whether Apple still asks for a privacy-focused
   choice such as Sign in with Apple was not checked.
3. **No privacy policy link inside the app (5.1.1(i)).** Settings > About shows a Legal row only
   when the build sets `EXPO_PUBLIC_MARKETING_SITE_URL` to your site
   ([legal-document-url.ts](../../apps/ai/meshrouter/apps/mobile/src/features/settings/lib/legal-document-url.ts)).
   The row opens `/legal` there, so publish that page with a link to `/privacy-policy`.
4. **No clear permission before data goes to an AI service (5.1.2(i)).** Voice settings only say
   which speech-to-text the microphone uses. Add a screen that names Groq and the AI providers and asks first.
5. **The address is fixed at build time.** A public store app can reach only one gate, so a stranger who
   downloads it cannot use their own. Consider TestFlight or your own builds
   ([who can use it](../decisions/who-can-use-it.md)).
6. **A paid Apple account is needed** to publish ([99 USD a year](https://developer.apple.com/programs/whats-included/)).

The description and keywords name no other company's product on purpose (guideline 2.3.7).
