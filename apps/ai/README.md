# MeshRouter

The current version of Mesh-Router. Prompt from a browser, Mac, iPhone or Apple Watch; the agents run on
your own computers. To run it, follow [the setup guide](../../docs/guides/meshrouter-setup.md).

The hosted copy puts a Cloudflare Worker (the gate) in front of the web app. It signs the owner in and
reaches each computer's server through a Cloudflare tunnel with no public hostname (Workers VPC).

| Folder | What is here |
|---|---|
| [`meshrouter/`](meshrouter/) | The app: server, web, Mac, iPhone and Watch. Based on T3 Code (see [`SNAPSHOT.md`](meshrouter/SNAPSHOT.md) and [how to bring in updates](../../docs/guides/update-from-t3-code.md)) |
| [`gate/`](gate/) | The Worker: sign-in and proxy to the computers |
| [`ops/`](ops/README.md) | Background services and tunnels for a Windows PC and a Mac |

Sign-in emails, Firebase values and Cloudflare ids are
placeholders here. Left out: the older `node/` daemon and its plan, which MeshRouter doesn't use.

To release a new version, or go back to an old one, follow [the production list](../../docs/guides/production.md).
