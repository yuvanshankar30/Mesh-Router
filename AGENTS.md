# MeshRouter: rules for agents and people

Public repo: yuvanshankar30/Mesh-Router. MeshRouter is an unofficial fork based on the T3 Code
source (MIT, apps/ai/meshrouter/LICENSE). It is not made, endorsed or supported by the T3 Code
team. Keep the credit and the MIT licence.

MeshRouter prompts coding agents from a browser, Mac, iPhone or Apple Watch. The agents run on
your own computers. It is for Apple devices and the browser: there is no Android app and no App
Store release. All emails, hosts, Firebase values and Cloudflare ids in this repo are examples.
Read README.md for the short version.

## Parts

| Path | What it is |
|---|---|
| apps/ai/meshrouter/ | The app: server, web, Mac, iPhone and Watch (apps/, packages/). Rules in its AGENTS.md. |
| apps/ai/gate/ | Cloudflare Worker: Google sign-in and proxy to each computer. Own lockfile. See its README. |
| apps/ai/ops/ | Scripts for Mac and Windows services, tunnels and Apple builds. See its README. |
| docs/ | Guides (index in docs/README.md), testing lists, design notes, multi-agent rules. |
| skills/ | Shared skills under open licences. Do not add personal ones. |
| checks.sh | Runs the checks on this computer. |

## Run it

Needs Node 26.15.1 and pnpm 12.26.0. From the repo root:

```sh
cd apps/ai/meshrouter
pnpm install
pnpm build
pnpm start
```

`pnpm dev` runs with live reload. Full steps: docs/guides/meshrouter-setup.md. Your own gate:
docs/guides/web-app.md.

## Checks

Checks run on GitHub for every pull request and every push to main
(`.github/workflows/checks.yml`). The Apple parts run there too, on GitHub's Macs, when a change
touches them (`.github/workflows/apple.yml`). A red check is a real failure to fix. `./checks.sh`
runs the same parts on your computer before you push; the Apple parts need a Mac with Xcode. Run
it from the repo root:

```sh
./checks.sh              # list the parts
./checks.sh types web    # only the parts your change touches
./checks.sh gate         # the gate package
./checks.sh apple        # dictation, watch, mac, iphone. Needs a Mac with Xcode
./checks.sh all          # everything except scripts
```

It prints one PASS or FAIL line per part. A part that could not run counts as FAIL.
`scripts` is T3 Code's and fails today; on GitHub it does not block. In the pull request, name
the parts of `./checks.sh` you ran and their result. Fix every red GitHub check.

## Change it

- Work on a new branch. Open a pull request. Never push to main, merge or deploy.
- Change one problem per pull request. Keep the diff small.
- Never put keys, tokens, passwords, `.env` or `.dev.vars` files, private emails or names, real
  hosts, or real chats or user data in the repo, a commit, a pull request or a log.
- Before you hand work to other agents, read docs/guides/orchestration.md.
- Do not commit plans, notes or scratch files.

## Where rules live

- AGENTS.md (this file), CONTRIBUTING.md and .github/pull_request_template.md: repo-wide.
- apps/ai/meshrouter/AGENTS.md: the app's code, tests and docs.
- apps/ai/meshrouter/docs/internals/15_testing.md: test rules.
- apps/ai/meshrouter/docs/internals/: architecture and area docs.
- docs/guides/meshrouter-setup.md: run it on your own computer.
- docs/guides/install-iphone.md: put it on your own iPhone and Watch with a free Apple ID.
- apps/ai/gate/README.md and apps/ai/ops/README.md: hosting and services.
- apps/ai/meshrouter/TRADEMARK.md and LICENSE: T3 Code names, logos and licence.
- apps/ai/meshrouter/SNAPSHOT.md: what this fork left out.
