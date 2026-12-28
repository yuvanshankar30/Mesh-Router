# Contributing

MeshRouter is an unofficial fork based on the T3 Code source (MIT). It is not made, endorsed or
supported by the T3 Code team. Keep the credit, the licence and `apps/ai/meshrouter/TRADEMARK.md`.

It is for the browser, Mac, iPhone and Apple Watch. There is no Android app and no App Store
release.

This repo is public. Never put keys, tokens, passwords, `.env` or `.dev.vars` files, your own
emails, names or hosts, or real chats and user data in an issue, commit or pull request.

## Set up

Needs Node 26.15.1 and pnpm 12.26.0. From the repo root:

```sh
cd apps/ai/meshrouter
pnpm install
pnpm build
pnpm start
```

docs/guides/meshrouter-setup.md has all the steps, including a gate of your own.

## Make a change

1. Work on a new branch. Never push to main.
2. Fix or build one thing. Keep the diff small.
3. Add a test when it guards a real regression (apps/ai/meshrouter/docs/internals/15_testing.md).
   Otherwise say how you checked the change by hand.
4. Run the checks for what you changed, from the repo root:

```sh
./checks.sh types web    # example: only these parts
./checks.sh              # list all parts
```

Checks run on GitHub for every pull request and every push to main, the Apple apps too when a
change touches them (`.github/workflows/apple.yml`). A red check is a real failure to fix.
`./checks.sh` runs the same parts on your computer before you push; the Apple parts
(`dictation`, `watch`, `mac`, `iphone`) need a Mac with Xcode.

- `iphone` also needs CocoaPods.
- `scripts` is T3 Code's and fails today; on GitHub it does not block.

5. Open a pull request and fill in the template. Say what you did not test.

## Pull requests

- One problem per pull request. Link the issue it fixes.
- A maintainer merges. Never push to main, merge or deploy yourself.
- UI changes need before and after screenshots, uploaded to the pull request.
- Fix every red check before asking for review.

## Rules and docs

- AGENTS.md: parts, checks and rules for agents and people.
- apps/ai/meshrouter/AGENTS.md: the app's rules.
- docs/guides/meshrouter-setup.md: setup guide.
- apps/ai/meshrouter/docs/internals/15_testing.md: how to write tests.
