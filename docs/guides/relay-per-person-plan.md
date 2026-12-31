# A relay for each person

A one-page plan for [issue 82](https://github.com/yuvanshankar30/Mesh-Router/issues/82). Today one object, `Gate`
([gate.ts](../../apps/ai/gate/src/gate.ts)), keeps every sign-in and also passes on every live connection, for all
people. One person's busy chats can therefore slow another's. The plan adds a second kind of object, `Relay`, one
for each person, named by their id in the settings.

## What stays in the one object

Sign-in, sessions and the watches they vouch for, one-time and connect codes, devices, the people list (`emails`),
the limits for signed-out callers and for each session, and computer monitoring. It stays the only place that says
who is signed in.

## What moves to the person's relay

Live connections, the watch's calls (a computer's answers can be large), the saved chat list, and the limits for a
person: live connections, saves and voice typing.

## How a session stays valid

- A connection starts as now: the Worker checks the request, then hands it to the relay of that person. The relay
  asks `Gate` whose session it is and which computers are theirs, never trusting a header for that.
- Asking `Gate` for every message would put everyone back in one line. So the relay keeps, for each session with a
  connection, the time it ends, and sets an alarm for the earliest. At that time it asks again, because use may
  have moved the end.
- A deploy restarts both kinds of object, so new settings reach both, as now.

## How an ended session reaches the relay

`Gate` ends sessions in one place (`end`). That place then calls the relay of the person, which closes that
session's connections.

- The relay adds a connection to its list first and then asks `Gate` once more. An end that came earlier shows in
  the answer; one that comes later finds the connection.
- A call that fails is written down in `Gate` and tried again from its alarm. The relay also asks again every
  minute. **This is weaker than now:** today a connection closes at once, always. In the failing case it may live
  up to a minute, while messages from the browser would still reach the computer.

## Moving the saved rows

On a person's first request after the change, the relay takes their rows from `Gate` in batches and notes when it
is done. Until then it answers from `Gate`, so no list looks empty. `Gate` keeps its copy, unchanged, for one
release. Removing a person or computer deletes rows in both.

## Going back

A new class needs a new migration (`v2`, in [settings.mjs](../../apps/ai/gate/scripts/settings.mjs)), and a site
[can't simply be undone](production.md#the-site) across one. Going back means a second deploy that sends
everything to `Gate` again but keeps the `Relay` class. Rows saved after the move must be copied back first, or
the saved list shows older rows until the web app saves them again.

## Tests

- All gate tests pass unchanged, and so does [the two-people check](people-design.md#tests-that-prove-it).
- Sign-out, removing a device, taking a person out and a session's time running out each close that person's
  connections, a watch's too, and nobody else's.
- The same when the call from `Gate` is made to fail, within the minute.
- A session that ends while a computer is still answering gets no connection.
- Rows move once, a second try adds nothing, and no relay ever holds another person's row.

## Measuring

Before building: with two made-up people, many chats open for one, time a message of the other from browser to
computer, and compare with the same person alone. [The speed check](../../apps/ai/meshrouter/docs/operations/06_speed-check.md)
has the local gate for this. Build it only if the gap is one a person would notice, and measure the same way after.

Not built. Needs a yes.
