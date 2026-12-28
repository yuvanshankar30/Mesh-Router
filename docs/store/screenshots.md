# Screenshots

Sizes from Apple's [screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications),
read on 2026-12-26. 1 to 10 per size. PNG or JPEG, no transparency.

## Sizes to make

| Device | Portrait pixels | Why |
|---|---|---|
| iPhone, medium Dynamic Island | 1206 × 2622 (or 1179 × 2556) | Marked required |
| iPhone, large Face ID | 1284 × 2778 | Required if you give no large Dynamic Island set. Or give 1320 × 2868 |
| iPad 13-inch | 2064 × 2752 | Required: the app [supports iPad](../../apps/ai/meshrouter/apps/mobile/app.config.ts) |
| Apple Watch (pick one size) | 416 × 496 (or 422 × 514) | Required with a watch app |

iPhone Duo sizes become required in April 2027 for apps built with the iOS 27.1 SDK or later. Check Apple's page then.

## Screens

iPhone and iPad:

1. Thread list with both computers.
2. A chat with a finished answer and a short code block.
3. New thread, with project and model chosen.
4. Dictation in progress.
5. An agent asking for approval.

Watch:

1. Home list with **Working** and **Needs you**.
2. New chat choices.
3. **Listening**.
4. A short answer.

## Made-up content

Use only this. No real project, path, name or email. Name the two computers as the app does (**pc**, **mac**).

| Project | Chat title | You | Agent |
|---|---|---|---|
| recipe-box | Add a search box | Add search to the recipe list. | Done. Typing now filters the list by title. 3 tests pass. |
| weather-cli | Fix the date bug | Tomorrow shows as today after 8 pm. | Fixed. The date now uses local time, not UTC. |
| garden-planner | Water reminders | Remind me to water every second day. | I added a schedule. Shall I turn it on? |
| trail-map | Speed up loading | Why is the map slow to open? | It loads every trail at once. I can load only the visible ones. |

Before saving each picture: no other company's logo or product name in view (pick a screen or crop so model and
provider marks do not show), no settings screen with licence text, no email address, battery and clock tidy.
