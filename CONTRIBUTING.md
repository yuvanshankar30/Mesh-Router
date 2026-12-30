# Contributing

MeshRouter is an unofficial fork of an MIT project. Keep the credit in [README.md](README.md) and the
copyright lines in `apps/ai/meshrouter/LICENSE`. Don't use the original project's name or logos anywhere else.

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

The [setup guide](docs/guides/meshrouter-setup.md) explains each step. While you work, `pnpm dev` runs the
app with live reload.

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

- It prints one PASS or FAIL line per part. A part that could not run counts as FAIL.
- `iphone` also needs CocoaPods. It creates or updates `apps/ai/meshrouter/apps/mobile/ios`, which Git ignores.

GitHub also uses the iPhone app in simulators: one run adds a computer with made-up chats, sends a
message, types in the terminal and opens a localhost page. Others take pictures in light, dark and the
largest text, and on a small iPhone. The pictures and results are at the bottom of the run's page for
14 days. To run the same on a Mac with Apple silicon and an iOS 26 simulator or newer:

```sh
.github/apple/build.sh                                    # the app, into built/
.github/apple/phone-tests.sh use built/MeshRouter.app     # or: looks, small
```

It makes its own simulator and deletes it. The pictures go to a new folder in `screenshots/`. New
tests go in `.github/apple/ui-tests/PhoneTests/PhoneTests.swift`, and their names in `phone-tests.sh`.

5. Open a pull request and fill in the template. Say what you did not test.

## Pull requests

- One problem per pull request. Link the issue it fixes.
- A maintainer merges. Never push to main, merge or deploy yourself.
- UI changes need before and after screenshots, uploaded to the pull request.
- Fix every red check before asking for review.

## Protect main (not turned on yet)

The owner turns these settings on in GitHub. They describe what to do now; they do not say GitHub already enforces them.

- **Changes reach `main` only by pull request.** Direct pushes are blocked. The two people and their agents work on branches and stop at a pull request; no agent pushes to `main`.
- **One review is required before merging.** A person reads the diff before it lands. An agent's own approval does not count.
- **Required checks are `Checks passed` and `Apple builds passed`.** These are the summary jobs in `.github/workflows/checks.yml` and `.github/workflows/apple.yml`. A red or missing check stops the merge.
- **Force pushes to `main` are blocked.** A rewritten history cannot replace commits others built on.
- **Secret scanning with push protection.** It stops a key or token before it is pushed and tells the pusher. Keep secrets out of the repo anyway.

## Check the setup guide

The "Setup guide" workflow (`.github/workflows/setup-guide.yml`) follows the
[setup guide](docs/guides/meshrouter-setup.md) on a clean Ubuntu and a clean Windows computer, up to the page
answering. Start it by hand: on GitHub, open **Actions**, **Setup guide**, **Run workflow**. If you
change a command in the guide, change it there and in the [README](README.md) too.

To run the same check on your own computer, after building in `apps/ai/meshrouter`:

```sh
node ../../../.github/scripts/check-setup-guide.mjs
```

It uses a temporary folder and a free port, checks that the page loads, then stops the server.

It can't sign in or send a message. A person does that on a computer that has not run MeshRouter before:
follow the guide from the first command, set up one agent, add an empty folder as a project, and send
`Reply with the word hello`. Write the system, its version, the agent and the result in
[issue #33](https://github.com/yuvanshankar30/Mesh-Router/issues/33). Leave out the pairing link, your
account name and the chat.

## Rules and docs

- [AGENTS.md](AGENTS.md): parts, checks and rules for agents and people.
- [apps/ai/meshrouter/AGENTS.md](apps/ai/meshrouter/AGENTS.md): the app's rules.
- [How to write tests](apps/ai/meshrouter/docs/internals/15_testing.md).
- Test by hand on a real [iPhone](docs/testing/iphone.md) and [Apple Watch](docs/testing/watch.md).
- [All guides](docs/README.md).
