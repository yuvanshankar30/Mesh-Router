# Wrist test

About ten minutes on a real Apple Watch, plus the time the iPhone takes to restart, for what a simulator can't show: sign-in through the iPhone, the
microphone, and what happens when your wrist goes down. Do it after a change to this app or to
`apps/mobile/modules/meshrouter-watch`, and before a release.

## Before you start

- Run `apps/ai/ops/install-iphone.sh` with the iPhone on a cable. Then check that MeshRouter is on the
  watch too (the Watch app on the iPhone lists it).
- Sign in to MeshRouter on the iPhone. Turn on one computer with a test project and a signed-in account.
  Have two computers on if you can, to test choosing between them.
- These are real prompts to a real account. Use the test project and the short prompts below.

## The test

Write pass or fail for each line. "Phone" is the iPhone, "watch" is the Apple Watch.

### 1. Sign in (2 minutes)

| | Do | Expect |
|---|---|---|
| 1.1 | Open MeshRouter on the watch for the first time. | It signs in by itself, or after one tap on **Sign in with iPhone**. Note which. Your chats appear. |
| 1.2 | Scroll down and tap **Sign out**. Close the app and open it again. | It stays signed out. |
| 1.3 | Lock the phone and put it in your pocket. Tap **Sign in with iPhone** on the watch. | It signs in, with the phone still locked. |

### 2. Choose and send by voice (3 minutes)

| | Do | Expect |
|---|---|---|
| 2.1 | Tap **New chat**. Change **Runner**, **Project**, **Account**, **Model** and one option of that model. | Each list shows the right names. Another runner brings its own projects and accounts. |
| 2.2 | Tap **Speak**. The first time, allow the microphone. Say "Count from one to three", then tap the red button. | The bars move as you speak. Your words appear as text. Nothing is sent yet. |
| 2.3 | Tap **Send**. | You feel a tap on your wrist, and the new chat opens. The answer appears without touching anything. |
| 2.4 | Open the same chat on the phone. | One message, not two, with the computer, account and model you chose. |
| 2.5 | On the watch, tap the **Reply** microphone, speak, then use **Edit** to change a word. Send it. | The changed text is what arrives. |
| 2.6 | Tap the **Model** button, choose another model and send one more reply. | The phone shows the new model for that reply. |

### 3. Stop (1 minute)

| | Do | Expect |
|---|---|---|
| 3.1 | Send "Write a very long story about a lighthouse." When **Working** shows, tap **Stop**. | **Working** goes away in a few seconds and the text stops growing. The phone shows it stopped too. |

### 4. Wrist down (1 minute)

| | Do | Expect |
|---|---|---|
| 4.1 | Start speaking, lower your wrist for five seconds, raise it, and finish. | Your words from before and after are there, or a clear message says what went wrong. |
| 4.2 | Send a prompt and lower your wrist at once. Raise it after ten seconds. | You are still signed in. The message was sent once, or the app offers to send it again. |

### 5. When the phone can't help (3 minutes)

Tap **Sign out** on the watch first. Then, for each line, tap **Sign in with iPhone**. The watch must
never wait forever, and must show the message in the last column.

| | Do | Expect |
|---|---|---|
| 5.1 | Phone signed out: on the phone, open **Settings**, tap **Account** and sign out. | "Sign in to MeshRouter on your iPhone, then try again." |
| 5.2 | Phone offline: sign in on the phone again. Then turn off its Wi-Fi and mobile data in the Settings app, and leave Bluetooth on. | "Your iPhone can't connect. Check its internet, then try again." |
| 5.3 | Phone away: turn off the phone. | "Can't reach your iPhone. Keep it close with Bluetooth on, then try again." |
| 5.4 | Phone locked: turn the phone on and don't unlock it. Wait for its lock screen. | "Your iPhone restarted. Unlock it once, then try again." |
| 5.5 | Unlock the phone and turn its Wi-Fi and mobile data back on. | It signs in and your chats appear. |

If the watch reaches the phone but gets no reply, it says "Your iPhone didn't answer. Unlock it, open
MeshRouter, then try again." No step here causes that on purpose. If you see it, write down when, and how long
the watch waited.

## After the test

- Open one GitHub issue for each failed line. Give the line number, what you saw, the exact message, and
  the watchOS, iOS and Apple Watch versions.
- The repo is public. Leave out real chats, recordings, email addresses, sign-in codes and device logs.
  Check screenshots for them too.
- Delete the test chats.
