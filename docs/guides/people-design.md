# Design: more than one person on a hosted copy

**Status: a proposal for [issue #9](https://github.com/yuvanshankar30/Mesh-Router/issues/9). Nothing here is built.**
Yuvan first answers [issue #36](https://github.com/yuvanshankar30/Mesh-Router/issues/36), then this page is approved,
then it is built. It is written for the answers recommended below. [What each answer changes](#what-each-answer-to-36-changes)
covers the others.

Goal: each person has their own account, computers and chats, nobody can reach another person's, and removing
someone ends their access. "The host" is whoever runs the copy and owns its Cloudflare account.

## The rule everything rests on

**One computer in the settings = one account on that machine = one owner.**

A computer's server runs as one user of that machine and doesn't know people apart. Projects
[are not a wall](../../apps/ai/meshrouter/docs/internals/04_environment-auth.md#the-environment-is-the-filesystem-boundary):
whoever can use a server can use its chats, files, terminal and AI accounts. So the gate decides who reaches which
server, and it never tries to divide one server between people. Two people on one machine need two accounts on it,
each with its own server, port, tunnel and token.

## People and computers

The settings file from issue #10 (`apps/ai/settings.json`, never committed; not merged yet) stays the only list.
`people` replaces `allowedEmails`, and every computer names its owner:

```json
"people": [
  { "id": "person-a", "emails": ["a@example.com"] },
  { "id": "person-b", "emails": ["b@example.com"] }
],
"computers": [
  { "id": "a-mac", "label": "MacBook", "owner": "person-a", "vpcServiceId": "YOUR_VPC_SERVICE_ID" }
]
```

The settings check refuses a computer with no owner or an unknown one, and an email listed twice. A refused file
can't be deployed, and a gate that finds one lets nobody in. An older file must be changed by hand: the check never
guesses an owner. There is no admin role in the app, so there is no admin page to attack.
A computer id is never given to another owner: the new owner's computer gets a new id.

**Inviting.** No invite links. A computer needs a private link that is fixed at deploy, so the host has to act anyway:

1. The host adds the person and their computer, creates its tunnel and private link, and sends the tunnel token privately.
2. The person installs the server on their computer and sends back its gate token privately.
3. The host saves that token as a Worker secret and deploys. The person signs in with Google.

Tell people before they join: the gate holds a token for their computer, so **the host could use that computer as
them**. Someone who doesn't want that should [run their own copy](meshrouter-setup.md).

**Removing.**

1. The host takes the person and their computers out of the settings and deploys. Their sign-in, sessions, watch and
   unused one-time codes stop working, and their live connections close.
2. The host deletes their computers' Worker secrets, private links and tunnels.
3. The person ends the gate's session on their computer. Their chats and files stay there and stay theirs.

Going back to an older version must use today's settings. A plain Cloudflare rollback also brings back the old list,
and with it the person who was removed.

## What is stored

| Where | What | When a person is removed |
|---|---|---|
| Settings file and Worker | Person ids, emails, computer names | Deleted by the host |
| Worker secrets | One token per computer, the voice key | Their computers' tokens deleted |
| Gate storage | Hashed sessions and one-time codes, with email and times; request counts | Deleted the first time the gate starts with the new settings |
| Saved chat list (now in Firestore) | Title, status, AI service, account name, computer, times | Their rows deleted |
| Google sign-in (Firebase) | Their account in the Firebase project | Deleted by the host |
| Their computer | Chats, files, AI sign-ins | Stays with them |
| Their browser, phone and watch | Copies of chats and drafts | Cleared at sign-out, and before another person's data is shown |

The gate stores no messages, files or recordings. Voice recordings pass through it to Groq.

**The saved chat list has to move.** The browser keeps it in Firestore directly, guarded by Firestore's own rules, which
are not in this repo. It was made for one owner: its rows name no person, and it knows only two fixed computer names.
Proposal: keep it in the gate's storage behind `/gate/saved`, each row with its person and computer, with the same
check as everything else. The other way is one Firestore folder per account plus new rules. That is a second place to
get right, and a person with two emails would get two lists.

## Where ownership is checked

One function, `computersOf(settings, email)`, is the only code that reads the full list for a request. It returns the
person's own computers, or none if anything is unclear. Every route gets that short list instead of the settings.
Another person's computer then gives exactly the same `404 unknown_computer` as one that doesn't exist, and is never
contacted. The email comes from the session, never from the request.

| What | Check |
|---|---|
| App pages and files, `/signin/*` | The same for everyone, with no personal data in them. The app needs a session |
| `POST /gate/signin`, `/gate/app/code`, `/gate/app/session` | The verified Google email must belong to a person |
| `POST /gate/app/watch` | The watch gets the phone's person, and ends with the phone's session |
| `/gate/session`, `/gate/active`, `/gate/signout` | Only the caller's own session |
| `POST /gate/signout-all` | **Changes:** ends that person's sessions, not everyone's. The host can still cut everyone off by deleting the computers' tokens |
| `GET /gate/computers` | **Changes:** own computers only |
| `/gate/watch/*` | **Changes:** own computers only, for lists, chats, accounts, send and stop |
| `/gate/saved` | **New:** the caller's own rows, for own computers only, for reading and writing |
| `POST /gate/transcribe` | **Changes:** a limit per person, so one can't use up another's |
| `/env/<id>/*`: API calls, files, previews, downloads | **Changes:** own computers only, before anything is sent |
| `/env/<id>/*`: live connections | **Changes:** checked in the Worker, again in the `Gate` object, and on each message from the browser. Sockets are limited per person |
| Anything else under `/gate` or `/env` | Refused, as now |

Chats and files need no check of their own: an id or a signed file link only works on the server that made it, and
the check above decides who reaches that server.

**Doors beside the gate.** T3 Connect, guest links, paired devices and linked computers are set up by an owner on
their own computer. The gate neither opens nor closes them, so removing someone from the gate doesn't end them.
Copying AI accounts (`send-accounts.py`), jobs across two computers (#27) and phone alerts (#38) must stay between
computers and devices of one owner.

## Tests that prove it

Two people, each with a stand-in computer that is online and records every request it gets. Person A tries; each test
also checks that **B's computer got no request**. Each test must fail when the ownership check is taken out.

1. A's computer list, watch list and saved list hold only A's.
2. For every route in the table: A asking for B's computer gets the same status and body as for a made-up name. This
   covers reads, writes, uploads, file links, live connections and all watch calls.
3. Path tricks that start at A's computer (`..`, encoded slashes, capitals) never reach B's.
4. B's chat id asked for on A's computer finds nothing. B's signed file link opened by A is refused.
5. A one-time code made for A never gives B's session, and A's phone can't sign a watch in as B.
6. A signing out everywhere leaves B's session and open connection working. A using up the voice or socket limit
   doesn't stop B.
7. Removing A while A has a browser, phone, watch, open connection and unused code: all stop, A's saved rows are gone
   and B notices nothing. Adding A again doesn't bring the old sessions back.
8. Settings with no people, no owner, an unknown owner or a shared email: the deploy stops, and the gate answers `503`.
9. B signs in on a browser and on a phone that A used, both after a sign-out and after A's session ran out: none of
   A's titles, drafts or computers appear.
10. By hand on the test copy (#12), with two real Google accounts and two test computers: tests 1, 2 and 7. This is
    the only proof that a real deploy closes live connections, and how fast.

## What each answer to #36 changes

| Question | Answer | What changes |
|---|---|---|
| Who | Only the two of you | Nothing in the design: two entries in `people` |
| | **Invited people (recommended)** | This page as written |
| | Anyone | Not covered. Needs sign-up, computers added without a deploy, abuse limits, account deletion, a privacy policy, and strangers trusting the host with their computers. Needs a new design |
| Computers | **Each brings their own (recommended)** | This page as written |
| | Share Yuvan's, an account per person | Same gate. The installers must first allow two servers on one machine: they use one fixed port, and on Windows one fixed folder |
| | Share one server | `owner` becomes a list. Everyone on it sees all its chats, files and AI accounts, so **#9's "Done when" can't be met between them**. Removing someone also means ending every session, link and scheduled task they made on it, and changing any key they could read |
| AI accounts | **Each uses only their own (recommended)** | Nothing in the gate: accounts live on the owner's computer |
| | Share | Whoever uses the server uses every account on it, with no limit per person. Check each provider's terms first (#36) |
| Cost | **The host pays for hosting and voice (recommended)** | The voice limit per person above. Apple's developer account needs no change here |
| | Each pays for their own voice | A voice key per person, and voice is off for people without one |

## Order of work, once approved

1. People, owners and the check in the gate, with tests 1 to 8 except the saved list.
2. The saved chat list moves behind the gate, with its tests. Yuvan deletes the old Firestore list.
3. The web, phone, Mac and watch apps: switching person, and "sign out everywhere" says it means you, not both accounts. Test 9.
4. Steps for adding and removing someone in the gate's README. Test 10.

Nobody new is added before the security review (#15) is done and test 10 has passed.

## Needed from you

- **Yuvan:** the four answers in #36.
- **Yuvan or Raymond:** approve this page, and say yes or no to three choices: no invite links, moving the saved chat
  list into the gate, and telling people that the host could use their computer.
