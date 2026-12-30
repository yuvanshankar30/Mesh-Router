# MeshRouter

Run AI coding agents, such as Claude Code and Codex, on your own computers, and steer them from a web browser, a Mac, an iPhone or an Apple Watch.

![The Mac app, a web browser, and the iPhone and Watch connect to the MeshRouter server on your own computer, which runs the coding agents in your projects](apps/ai/meshrouter/docs/user/images/how-it-works.svg)

- **Use your own accounts.** Claude, ChatGPT and [other agents](apps/ai/meshrouter/docs/user/install.md#providers) in one place.
- **Pick up a chat anywhere.** Start at your desk, answer from your phone or watch.
- **Talk instead of type.** The iPhone app adds a dictation keyboard you can use in other apps too (iOS 26 or later).
- **Split big jobs.** One agent can hand parts of the work to others.

## Quick start

You need [Git](https://git-scm.com/downloads), [Node](https://nodejs.org/en/download) 26.15.1 and an account for one agent. On Windows, read [these notes](docs/guides/meshrouter-setup.md#on-windows) first.

```bash
git clone https://github.com/yuvanshankar30/Mesh-Router.git
cd Mesh-Router/apps/ai/meshrouter
npm install -g pnpm@12.26.0
pnpm install
pnpm build
pnpm start
```

Then open the `pairingUrl:` link that appears in the terminal. Set up your agent, add a project folder and send
a message ([full steps](docs/guides/meshrouter-setup.md#run-it)).

To use your phone, [connect it straight to your computer](docs/guides/meshrouter-setup.md#connect-a-phone). No website is needed.
To run the agents on a machine with no screen, see [a server or virtual machine](docs/guides/meshrouter-setup.md#a-server-or-virtual-machine).

## Guides

- [Set up on one computer](docs/guides/meshrouter-setup.md): start here
- [Your own website](docs/guides/web-app.md), optional: reach your computers from any browser. Needs Cloudflare, Firebase and your own domain. Only the Apple Watch app cannot work without it
- [iPhone and Apple Watch](docs/guides/install-iphone.md): install with a free Apple ID
- [Mac app](apps/ai/meshrouter/apps/mac/README.md): build it yourself
- [All guides](docs/README.md), including dictation and help

There is no App Store version and no Android app. To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Credit and licence

MeshRouter is an unofficial fork (a changed copy) of [T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools, Inc., under the [MIT licence](apps/ai/meshrouter/LICENSE). It is not made, endorsed or supported by the T3 Code team. Their name and logos are not covered by that licence, so MeshRouter does not use them. The [skills](skills/README.md) come from other people and keep their own licences.
