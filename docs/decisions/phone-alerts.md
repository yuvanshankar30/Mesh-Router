# Decision: phone alerts

Status: design only. Nothing here is built. Prices and Apple rules read on 2026-12-26.

**Recommendation:** the gate checks your computers every 30 seconds and sends "finished", "failed" and "needs an
answer" straight to Apple's push service. It needs a paid Apple account. Size: **medium**.

## How alerts work in the code today

This is the original design ([user guide](../../apps/ai/meshrouter/docs/user/mobile-notifications.md),
[MeshRouter Connect](../../apps/ai/meshrouter/docs/internals/06_meshrouter-connect.md)):

1. The phone signs in to MeshRouter Connect and registers its push token with a hosted relay
   ([remoteRegistration.ts](../../apps/ai/meshrouter/apps/mobile/src/features/agent-awareness/remoteRegistration.ts)).
2. The computer is linked to the relay and "Publish agent activity" is on.
3. The computer turns each thread into a phase: waiting, completed, failed and so on
   ([agentAwareness.ts](../../apps/ai/meshrouter/packages/shared/src/agentAwareness.ts)) and sends it to the relay
   ([AgentAwarenessRelay.ts](../../apps/ai/meshrouter/apps/server/src/relay/AgentAwarenessRelay.ts)). That includes
   project and thread titles and the model name.
4. The relay sends the push. A tap opens the thread
   ([notificationPayload.ts](../../apps/ai/meshrouter/apps/mobile/src/features/agent-awareness/notificationPayload.ts)).

## What stops it in MeshRouter

- The relay address and sign-in key are built as `null`, so the phone never registers
  ([app.config.ts](../../apps/ai/meshrouter/apps/mobile/app.config.ts)).
- The gate blocks the linking routes (MeshRouter Connect and `/api/connect/*`), so a computer cannot be linked through it
  ([proxy.ts](../../apps/ai/gate/src/proxy.ts)).
- The relay's own code is not in this repo.
- The gate has no push code and stores no push token ([gate.ts](../../apps/ai/gate/src/gate.ts)).
- A free-account build removes the push permission
  ([plugin](../../apps/ai/meshrouter/apps/mobile/plugins/withoutIosPersonalTeamCapabilities.cjs)).
- Settings still tells the user that notifications need MeshRouter Connect
  ([SettingsNotificationsRouteScreen.tsx](../../apps/ai/meshrouter/apps/mobile/src/features/settings/SettingsNotificationsRouteScreen.tsx)).

## Smallest design

**Watch.** The gate already reads each computer's thread list for the Apple Watch
([watch.ts](../../apps/ai/gate/src/watch.ts)). While at least one phone is registered, a timer in the gate's one
Durable Object reads it every 30 seconds. No change to the computers. No new secret on them.

**Decide.** For each top-level thread, remember the last thing alerted:

- needs an answer: a new pending request, or a plan waiting for approval;
- finished or failed: a new latest run ended that way.

The first read after registration only records; it sends nothing. A run you stopped, a quiet scheduled run, a
subagent's result and a thread still waiting on background work send nothing
(copy the rules in [agentAwareness.ts](../../apps/ai/meshrouter/packages/shared/src/agentAwareness.ts)).

**Send.** The gate signs a short token with your Apple push key (it already uses `jose`) and posts to APNs.
No chat text, titles or project names:

```json
{
  "aps": { "alert": { "title": "MeshRouter", "body": "An agent on your Mac needs an answer." }, "sound": "default" },
  "body": { "deepLink": "/threads/<environmentId>/<threadId>" }
}
```

The other two bodies: "An agent on your Mac finished." and "An agent on your Mac failed."
The app reads the custom data from the `body` key
([expo-notifications source](https://github.com/expo/expo/blob/main/packages/expo-notifications/ios/ExpoNotifications/Notifications/NotificationRecords.swift)),
so the existing tap handling works.

## What is stored, and for how long

| Stored in the gate | Removed |
|---|---|
| Push token, sandbox or production, hash of the session that added it, last-seen time | At sign-out, at sign-out everywhere, when Apple answers that the token is dead, or after 30 days without the app registering again |
| Computer, thread ID, last alerted state and run or request ID | When the thread leaves the list, and all rows when no phone is left |

## Adding and removing a phone

- **Add:** signed in and notifications allowed, the app gets the token and posts it to `/gate/push/register`. It does
  this at each launch, which refreshes the 30 days.
- **Remove:** sign-out sends the token to `/gate/push/unregister` first. The gate also deletes rows belonging to the
  session on sign-out. **Sign out everywhere** deletes every row, which covers a lost phone.
- **Choice to make:** a connected phone's session ends by itself after 14 idle days
  ([config.ts](../../apps/ai/gate/src/config.ts)). If that removed the phone, alerts would stop without a word. So the
  design keeps alerts after a session expires, and only a real sign-out or the 30 days removes the phone. The alert
  holds no private text, and opening it still needs a sign-in.

## Free or paid Apple account

| | Free | Paid (99 USD a year) |
|---|---|---|
| Push notifications | **No** | Yes |
| App stays installed | 7 days | Normal |

Sources: [supported capabilities](https://developer.apple.com/help/account/reference/supported-capabilities-ios),
[memberships](https://developer.apple.com/support/compare-memberships/),
[program price](https://developer.apple.com/programs/whats-included/).

With a free account this design cannot work. A possible free route is Web Push from the web app added to the
Home Screen (iOS 16.4 or later, [no Apple membership](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)).
The web app has a manifest but no push code; that route was not designed here.

## Cost

- Apple: 99 USD a year.
- Cloudflare: likely free. Every 30 seconds is 2,880 timer runs a day, and each writes at least one row, against free
  limits of 100,000 requests and 100,000 rows written a day
  ([Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)). Duration use was
  estimated, not measured. Paid Workers starts at 5 USD a month
  ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)).

## Choices considered

| Choice | Work | Why or why not |
|---|---|---|
| A. Gate checks every 30 s | Medium | **Recommended.** Gate and phone only. Up to 30 s late. A request that opens and closes between checks is missed |
| B. Each computer tells the gate | Medium to large | Instant, but changes the server and adds a secret and an open route per computer |
| C. Restore the hosted relay | Large | Needs a second service, a second sign-in and a database |

## Files to change

| File | Change |
|---|---|
| `apps/ai/gate/src/push.ts` (new) | Compare states, sign, send |
| [`gate.ts`](../../apps/ai/gate/src/gate.ts) | Two tables; delete rows in `end` and `endAll`; share the one timer with session expiry |
| [`core.ts`](../../apps/ai/gate/src/core.ts) | Register and unregister routes |
| [`config.ts`](../../apps/ai/gate/src/config.ts) | Secrets `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC` |
| [`gate README`](../../apps/ai/gate/README.md) | Setup and what is stored |
| [`gate test`](../../apps/ai/gate/test/gate.test.ts) | Register, sign-out removal, one alert per change, no titles in the payload |
| [`session.ts`](../../apps/ai/meshrouter/apps/mobile/src/gate/session.ts) | Unregister before sign-out |
| `apps/ai/meshrouter/apps/mobile/src/features/agent-awareness/gateRegistration.ts` (new) | Get the token and register |
| [`App.tsx`](../../apps/ai/meshrouter/apps/mobile/src/App.tsx) | Start registration |
| [`SettingsNotificationsRouteScreen.tsx`](../../apps/ai/meshrouter/apps/mobile/src/features/settings/SettingsNotificationsRouteScreen.tsx) | One on/off switch for the gate build, no MeshRouter Connect text |
| [`translations`](../../apps/ai/meshrouter/apps/mobile/src/i18n) | New text |

Also update [privacy-policy.md](../store/privacy-policy.md) and [privacy-answers.md](../store/privacy-answers.md): a push
token is a Device ID.

Not included: Android, Live Activities, widgets, per-alert settings.

## First step, before building

Send one test push from a **deployed** Worker. APNs requires HTTP/2. Cloudflare's local runtime does not provide it
([workerd report](https://github.com/cloudflare/workerd/issues/4841)), and no official Cloudflare page promising it
for `fetch` was found. If it fails, the gate cannot send directly and this design needs a different sender.
