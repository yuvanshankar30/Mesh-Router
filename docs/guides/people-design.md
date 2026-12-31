# Design: more than one person on a hosted copy

**Status: built for [issue #9](https://github.com/yuvanshankar30/Mesh-Router/issues/9), with every recommended answer.**
The gate's part is built, with tests 1 to 8: people and owners, the checks below, and the saved chat list in the gate.
The apps' part is built too, with test 9. **Left:** test 10 by hand on the test copy. Until test 10 has passed, add
nobody. [What each answer changes](#what-each-answer-to-36-changes) covers the answers that were not chosen.

This is not the owner's decision for their own site. The four questions in the
[decision](../decisions/who-can-use-it.md) are still open there, and the recommendation is still one person per
install. The code supports both that setup and the one described here.

One thing differs from the first proposal: an older settings file with only `allowedEmails` stays valid.
See [People and computers](#people-and-computers).

Goal: each person has their own account, computers and chats, nobody can reach another person's, and removing
someone ends their access. "The host" is whoever runs the copy and owns its Cloudflare account.

## Still open for the owner's own site

The four questions are:

1. Who may use it?
2. Own or shared computers?
3. Own or shared AI accounts?
4. Who pays?

## What this design is built for

- The four answers in [#36](https://github.com/yuvanshankar30/Mesh-Router/issues/36): invited people, each with their own
  computers and their own AI accounts, and the host pays for hosting and voice. These are the answers this design
  supports, not the owner's choice for their own site.
- [No invite links](#people-and-computers): the host adds each person by hand.
- [The saved chat list moves](#what-is-stored) from Firestore into the gate.
- People are told before they join that the host could use their computer.

## The rule everything rests on

**One computer in the settings = one account on that machine = one owner.**

A computer's server runs as one user of that machine and doesn't know people apart. Projects
[are not a wall](../../apps/ai/meshrouter/docs/internals/04_environment-auth.md#the-environment-is-the-filesystem-boundary):
whoever can use a server can use its chats, files, terminal and AI accounts. So the gate decides who reaches which
server, and it never tries to divide one server between people. Two people on one machine need two accounts on it,
each with its own server, port, tunnel and token.

## People and computers

The settings file from issue #10 (`apps/ai/settings.json`, never committed) stays the only list.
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
can't be deployed, and a gate that finds one lets nobody in. An older file with only `allowedEmails` means what it
always did: one person (id `owner`) with all those emails, who owns every computer. Its computers name no owner, and a
file with both lists is refused. There is no admin role in the app, so there is no admin page to attack.
A computer id is never given to another owner: the new owner's computer gets a new id. A person's id is never given to
someone else either. An email may move to another person: the gate notes whose each one was, and ends what it had signed in.

**Inviting.** No invite links. A computer needs a private link that is fixed at deploy, so the host has to act anyway:

1. The host adds the person and their computer, creates its tunnel and private link, and sends the tunnel token privately.
2. The person installs the server on their computer and sends back its gate token privately.
3. The host saves that token as a Worker secret and deploys. The person signs in with Google.

Tell people before they join: the gate holds a token for their computer, so **the host could use that computer as
them**. Someone who doesn't want that should [run their own copy](meshrouter-setup.md).

**Removing.**

1. The host takes the person and their computers out of the settings and deploys. Their sign-in, sessions, watch and
   unused one-time codes stop working, and their live connections close. A download that is already running can still
   finish.
2. The host deletes their computers' Worker secrets, private links and tunnels.
3. The person ends the gate's session on their computer. Their chats and files stay there and stay theirs.

These steps are enough only when the computer belongs to the person who leaves. On someone else's machine their server
keeps running, and so do the [doors beside the gate](#where-ownership-is-checked). [Sharing a machine](#sharing-a-machine)
has the extra steps.

Going back to an older version must use today's settings. A plain Cloudflare rollback also brings back the old list,
and with it the person who was removed.

## What is stored

| Where | What | When a person is removed |
|---|---|---|
| Settings file and Worker | Person ids, emails, computer names | Deleted by the host |
| Worker secrets | One token per computer, the voice key | Their computers' tokens deleted |
| Gate storage: sign-ins | Hashed sessions and one-time codes, with email and times, and whose each email is | Deleted the first time the gate starts with the new settings |
| Gate storage: request counts | Counts per minute, some under the visitor's IP address | Nothing to do: a count over a minute old is deleted the next time the gate counts a request |
| Gate storage: saved chat list (before, in Firestore) | Chat id, title, a summary (the title's first line, up to 280 characters), status, AI service, account name, computer, times | Their rows deleted |
| Google sign-in (Firebase) | Their account in the Firebase project | Deleted by the host |
| Their computer | Chats, files, AI sign-ins | Stays with them, unless the [machine is shared](#sharing-a-machine) |
| Their browser, phone and watch | Copies of chats and drafts | Cleared at sign-out, and before another person's data is shown |

The gate stores no messages, files or recordings. Voice recordings pass through it to Groq.

**The saved chat list had to move.** The browser kept it in Firestore directly, guarded by Firestore's own rules, which
are not in this repo. It was made for one owner: its rows name no person, and it knew only two fixed computer names.
Now it is in the gate's storage behind `/gate/saved`, each row with its person and computer, with the same
check as everything else. The other way was one Firestore folder per account plus new rules. That is a second place to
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
| `/gate/devices`, `/gate/devices/*` | **Changes:** lists, approves and removes the caller's own devices only |
| `POST /gate/app/connect`, `/gate/app/connect/finish` | The device gets the person whose browser made and approved the code |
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

**Doors beside the gate.** MeshRouter Connect, guest links, paired devices and linked computers are set up by an owner on
their own computer. The gate blocks their web addresses, but a signed-in person can still create some of them through
the app, if the computer's token allows it. Removing someone from the gate doesn't end them.
Copying AI accounts between computers, jobs across two computers (#27) and phone alerts (#38) must stay between
computers and devices of one owner.

## Tests that prove it

Two people, each with a stand-in computer that is online and records every request it gets. Person A tries; each test
also checks that **B's computer got no request from A**. Tests 1 to 9 must each fail when the rule they cover is taken
out. The table below the list names that rule.

1. A's computer list, watch list and saved list hold only A's.
2. For every route in the table under "Where ownership is checked": A asking for B's computer gets the same status and
   body as for a made-up name. This covers reads, writes, uploads, file links, live connections and all watch calls.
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

`node apps/ai/gate/scripts/two-people.mjs` runs tests 1, 2 and 7 on this computer, with a local gate and two local
servers. With `--site URL` it runs them on the test copy, for test 10; the top of the script says how. A deploy
restarts the gate, so it closes every live connection, B's too: B's must open again without a sign-in.

| Test | Fails when this is taken out |
|---|---|
| 1 | `computersOf`. For the saved list, the check that a row belongs to the caller |
| 2, 3 | `computersOf` |
| 4, chat id | A request goes only to the computer named in its address, never to one found by its chat id |
| 4, file link | `computersOf` |
| 5 | A code, and a watch, belong to the person who was signed in when they were made |
| 6 | "Sign out everywhere" ends one person's sessions, and limits are counted per person |
| 7 | An email that is no longer in the settings loses its sessions, codes, connections and saved rows |
| 8 | The settings check |
| 9 | The apps clear one person's data before showing another's |

## What each answer to #36 changes

| Question | Answer | What changes |
|---|---|---|
| Who | Only the two of you | Nothing in the design: two entries in `people` |
| | One person per install | This page isn't needed until a second person shares a gate. Each person hosts their own gate, lists only themselves and pays their own bills |
| | **Invited people (recommended)** | This page as written |
| | Anyone | Not covered. Needs sign-up, computers added without a deploy, abuse limits, account deletion, a privacy policy, and strangers trusting the host with their computers. Needs a new design |
| Computers | **Each brings their own (recommended)** | This page as written |
| | Share the owner's, an account per person | Same gate, but **removing someone in the gate no longer ends their access**: see [Sharing a machine](#sharing-a-machine). The installers must also first allow two servers on one machine: they use one fixed port, and on Windows one fixed folder |
| | Share one server | `owner` becomes a list. Everyone on it sees all its chats, files and AI accounts, so **#9's "Done when" can't be met between them**. Removing someone also means ending every session, link and scheduled task they made on it, and changing any key they could read |
| AI accounts | **Each uses only their own (recommended)** | Nothing in the gate: accounts live on the owner's computer |
| | Share | Whoever uses the server uses every account on it, with no limit per person. Check each provider's terms first (#36) |
| Cost | **The host pays for hosting and voice (recommended)** | The voice limit per person above. Apple's developer account needs no change here |
| | Each pays for their own voice | A voice key per person, and voice is off for people without one |

### Sharing a machine

This is only for the answer "Share the owner's, an account per person". The machine stays with the owner when someone leaves,
and their server there starts again by itself. MeshRouter Connect, paired devices, linked computers, guest links and
scheduled tasks set up on it would keep working. So after the steps under "Removing", the owner also does this on the machine:

1. Stops that person's server and tunnel, and removes them so that they don't start again.
2. Closes their account on the machine, so that no password, key or running program of theirs still works.
3. Unlinks that server from MeshRouter Connect. Its sessions, paired devices, linked computers, guest links and scheduled tasks
   stop with it, but they are saved in its data. If that data is kept, they must be ended before the server is ever
   started again.

**Their chats and files:** The owner controls the machine, so he decides, not the person who leaves. Proposal, agreed before
they join: they get a copy and sign out of their AI accounts first, then the owner deletes the account and its files.

Three more things come with this answer. Each person needs a standard account that can't read anyone else's files, because
the gate can't check that. **Another user of the machine can also take a port while its owner's server is stopped.** The
gate would then send them that person's requests and token, and file permissions don't stop it. So before it sends the
token, the gate must check that it reached the right server, with a test for a stranger on the port. Until that is
built, don't offer this answer. And test 10 also has to remove a second account on one real machine, and show that none of
these ways in still work.

## Order of work, once approved

1. **Built:** people, owners and the check in the gate, with tests 1 to 8 except the saved list
   (`apps/ai/gate/test/people.test.ts` and `settings.test.ts`).
2. **Built:** the saved chat list behind `/gate/saved`, which the web and Mac apps now use. Left: the owner deletes the
   old Firestore list.
3. **Built:** the web, phone, Mac and watch apps clear one person's chats and drafts before they show the next
   person's. Test 9.
4. **Built:** steps for [adding and removing someone](../../apps/ai/gate/README.md#people) in the gate's README. Left: test 10, by hand.

Nobody new is added before test 10 has passed. The security review (#15) is [recorded](../security-review.md).
