# Decision: who can use MeshRouter

Status: open. The owner has not decided these questions for their own site. The code now supports both one person per
install and invited people on one gate ([people design](../guides/people-design.md)). Terms and prices read on
2026-12-26. This is not legal advice.

**Recommendation: one person per install.** Each person uses their own computer, their own gate, their own AI
accounts, and pays their own bills.

## How it worked when this was written

Since then the gate can hold [more than one person](../guides/people-design.md), each with their own computers.
An older settings file with only `allowedEmails` still works as one person.

- The gate admits a fixed list of addresses, `allowedEmails` in the [hosting settings](../../apps/ai/gate/README.md#hosting-settings).
- There is no separation between them. Anyone signed in reaches the same computers with the same token
  ([proxy.ts](../../apps/ai/gate/src/proxy.ts)), so they see the same chats and use the same AI accounts.
- The gate knows exactly two computers, `pc` and `mac` (same file).
- The [setup guide](../guides/meshrouter-setup.md) already says: your own computer, your own accounts.

## What the providers say

| Provider | Rule | Source |
|---|---|---|
| Anthropic, consumer plans (effective 2025-10-08) | No sharing login, API key or credentials; no making your account available to anyone else. 18 or older. Automated access only by API key or where Anthropic explicitly permits it | [Consumer terms](https://www.anthropic.com/legal/consumer-terms) |
| Anthropic, Claude Code | A user may sign in to the unmodified Claude Code program with their own plan. Third-party developers may not offer Claude.ai login or route requests through plan credentials for their users; they should use API keys. Plan limits assume ordinary individual use | [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |
| Anthropic, API and business (dated 2025-06-17) | You may build products for your own users. No reselling without approval | [Commercial terms](https://www.anthropic.com/legal/commercial-terms) |
| OpenAI, consumer (effective 2026-01-01) | No sharing credentials or making your account available to anyone else. 13 or older | [Terms of use](https://openai.com/policies/terms-of-use/) |
| OpenAI, business (effective 2026-01-01) | No shared logins; one end user per user account; no reselling | [Services agreement](https://openai.com/policies/services-agreement/) |
| OpenAI Codex | Each person signs in with their own account. API keys are recommended for automation | [Codex sign-in](https://learn.chatgpt.com/docs/auth) |
| Google Antigravity (no date shown) | No sharing, pooling or reselling your entitlement across users. No use of its credentials inside other software. Running the unmodified tool through its supported interfaces is allowed | [Terms](https://antigravity.google/terms), [FAQ](https://antigravity.google/docs/faq) |
| Google account (effective 2026-07-30) | No clear sharing rule in the general terms | [Google terms](https://policies.google.com/terms) |

**Could not confirm:**

- Whether using your own Claude plan through MeshRouter is allowed. The server uses Anthropic's Agent SDK
  ([package.json](../../apps/ai/meshrouter/apps/server/package.json)), and the Claude Code page tells
  developers building with it to use API keys. An API key avoids the question.
- Whether Antigravity's "supported interfaces" cover how MeshRouter drives it.
- The rules for Groq, OpenCode providers and any other agent tool were not checked.

## 1. Who may use it?

| Choice | Cost | Work | Risk |
|---|---|---|---|
| A. Only the owner | None extra | None. List one address | Low |
| B. Owner and a few trusted people on one gate | Low | Built: per-person computers, tokens and data ([people design](../guides/people-design.md)); test 10 by hand still to do | Medium: the host could use an invited person's computer. Until test 10 passes, add nobody |
| C. Anyone, as a public service | Hosting, support, Apple fee | Very large | Very high: you hold other people's code and need API keys or provider approval |

**Recommend A.** Others who want it install their own copy.

## 2. Own or shared computers?

| Choice | Cost | Work | Risk |
|---|---|---|---|
| A. Each person's own computer | They buy and power it | None beyond the setup guide | Low |
| B. Shared computer, separate OS user and server per person | One machine | Medium to large: the gate must map each person to their server | Medium: the machine's admin can read everything |
| C. Shared computer and server | One machine | None | High: shared files, keys, chats and accounts |

**Recommend A.** An agent can run commands on the computer. Treat access to the gate as access to the machine.

## 3. Own or shared AI accounts?

| Choice | Cost | Work | Risk |
|---|---|---|---|
| A. Own account or own API key each | A plan or usage per person | None | Low. API keys are the clearest for Claude |
| B. One business workspace with a seat each | Per seat | Medium: each person still needs their own server and sign-in | Low to medium |
| C. One shared account | One plan | None | Breaks the Anthropic, OpenAI and Antigravity rules above. The account can be suspended |

**Recommend A.** Do not do C.

## 4. Who pays?

| Item | Price found | Source |
|---|---|---|
| Claude Pro / Max | 20 USD a month / from 100 USD a month | [Claude pricing](https://claude.com/pricing) |
| Claude Team, standard seat | 25 USD a month, 20 yearly | [Claude pricing](https://claude.com/pricing) |
| ChatGPT Plus / Pro | 20 USD a month / from 100 USD a month | [ChatGPT pricing](https://chatgpt.com/pricing) |
| Google AI Pro / Ultra | 19.99 USD a month / 99.99 USD a month | [Google AI plans](https://one.google.com/about/google-ai-plans/) |
| Cloudflare Workers | Free tier, then from 5 USD a month | [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| Apple Developer Program | 99 USD a year | [Apple](https://developer.apple.com/programs/whats-included/) |

Not checked: ChatGPT Business seat price, Groq, Firebase, a domain name, tax, electricity. Prices vary by country.

| Choice | Cost to owner | Work | Risk |
|---|---|---|---|
| A. Each person pays their own | Own only | None | Low |
| B. Owner pays for others with business seats or API billing | Grows with use | Medium: budgets and limits | Medium: surprise bills; consumer plans cannot be used this way |
| C. Owner charges others | Plus billing and tax | Very large | High: no reselling without approval |

**Recommend A.**

## What would change the answer

A real need for a second person on the same computers. Then read the [people design](../guides/people-design.md),
pass test 10 by hand on the test copy, and only then add the address to the gate.
