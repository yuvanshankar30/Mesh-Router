# Security review for 1.0

What was reviewed for [issue 15](https://github.com/yuvanshankar30/Mesh-Router/issues/15), on December 28 and 29, 2026.
It was done by AI reviewers: each part by one that did not write the code, and the joined version by others again. It is
not an audit by a security company.

| Part | What was read | Result |
| --- | --- | --- |
| Sign-in site (`apps/ai/gate`, web, phone, Watch and Mac sign-in) | Google sign-in, sessions, cookies, one-time codes, the proxy and live connections, limits, saved chat list, logs, security headers, what is in the built site | Serious findings fixed, each with a test |
| Server (`apps/ai/meshrouter/apps/server`) | Routes and rights, links between computers, handoffs, job stop, accounts and keys, file previews, backups | Findings fixed, each with a test |
| Install scripts, GitHub workflows, Mac, iPhone and Watch apps | Tokens on command lines and in logs, file rights, downloads, workflow rights, web view bridges, stored keys | Findings fixed, each with a test |
| This repository | Keys, private addresses and hosts, in the files and in the history | No live key found |

No serious finding is open. The tests ran on local copies with made-up computers and accounts.

## Not covered

- The live site, a real Cloudflare tunnel, real accounts and real devices.
- All of the code from the [original project](../README.md). The parts named above were read first.
- Two real people on one site: [test 10](guides/people-design.md#tests-that-prove-it) is still to be done by hand.
- One relay object serves everyone on a site, so one heavy user can slow the others down. Invite only people you trust.

## Report a problem

MeshRouter has no private address yet. Open an
[issue](https://github.com/yuvanshankar30/Mesh-Router/issues) that says you found a security problem,
without the details.
