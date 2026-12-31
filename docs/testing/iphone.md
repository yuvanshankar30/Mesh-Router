# iPhone test (46 minutes)

Use a real iPhone. Tick each box only when you see the result. If a line fails, write what you saw under it.

Words in **bold** are what the app shows. The two computers appear as **pc** and **mac**
([gate](../../apps/ai/gate/src/core.ts)).

## Before you start (not part of the 46 minutes)

- [ ] Your gate is running and your address is in the build: `origin` in `apps/ai/settings.json`, or
      `MESHROUTER_GATE_URL` without that file ([app.config.ts](../../apps/ai/meshrouter/apps/mobile/app.config.ts)
      stops when both are set and differ). For a test build, set `MESHROUTER_SETTINGS` to the full path of
      `apps/ai/settings.test.json`. Without it the app says
      **This copy has no web app address.** The gate is the new one: `apps/ai/ops/check-gate.sh <site-url>` says `OK`.
- [ ] With a free Apple account, also set `MESHROUTER_IOS_PERSONAL_TEAM=1` and
      `MESHROUTER_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.meshrouter` with your own id (same file). The
      install [stops opening after 7 days](https://developer.apple.com/support/compare-memberships/).
- [ ] Both computers are on. Each has a project and a signed-in AI account.
- [ ] One computer has two API accounts, for the account marks check.
- [ ] One chat already exists with a long history (50 or more messages).
- [ ] Voice typing is set up on the gate (`GROQ_API_KEY`, see the [gate README](../../apps/ai/gate/README.md)).
- [ ] You have your own Groq key from console.groq.com, not added to the app yet. The keyboard needs iOS 26.

## A computer added on the iPhone, without a website (3 min)

On the computer, show a code: **Connect a phone** in the account menu, or the `link` word of the
[install script](../../apps/ai/ops/README.md#install-and-update).

- [ ] On a phone that is not connected, tap **Add a computer**, then **Scan QR code** and scan it. **Expect:** the computer's chats show. No sign-in.
- [ ] Send a message there. **Expect:** the answer appears as it is written.
- [ ] Also connect your website (below), then **Sign out**. **Expect:** the computer you added yourself stays, and still answers.
- [ ] Remove the computer on the phone and add it again. Swipe the app away and open it. **Expect:** it is still there.

## Connect with a code (3 min)

Have your website open and signed in on a computer. Start with a phone that is not connected and was never
asked for the camera (delete the app first, or reset it in Settings > General > Transfer or Reset).

- [ ] Open the app. **Expect:** **Welcome to MeshRouter**, **Scan website code** and **Paste website code**. No Google button.
- [ ] Copy any other text, then tap **Paste website code**. **Expect:** **That isn't a MeshRouter code.**
- [ ] On the website open the account menu, **Devices**, **Connect a device**, and sign in with Google.
      **Expect:** a QR code and **Copy code**.
- [ ] Tap **Scan website code** on the phone. **Expect:** iOS asks for the camera and names the code from your website. Allow it and scan.
- [ ] **Expect:** both screens show the same four digits, and the phone is still not connected. Tap **Cancel** on the phone, then **Scan website code**
      and scan the same QR code again. **Expect:** **That code was used or is too old. Get a new one.**
- [ ] On the website choose **Cancel**, make a new code and scan it. Compare the digits, then choose **Connect** on the website.
      **Expect:** the website says **Approved** and the thread list opens on the phone.
- [ ] Open **Devices** on the website. **Expect:** your iPhone by its model name, last used today. With a Watch: **With Apple Watch.**
- [ ] Tap the gear tab. **Expect:** **Account** shows your email.
- [ ] Tap **Computers**. **Expect:** **pc** and **mac**, both connected.

## Chat and voice (4 min)

- [ ] On the **Chats** tab, tap **Start a session** at the bottom. Choose a project on **mac**. Type "Say hello" and tap **Send**. **Expect:** the answer appears as it is written.
- [ ] Tap the microphone (**Start dictation**) for the first time. **Expect:** iOS asks to use the microphone. Allow it.
- [ ] Say one sentence, then tap **Stop voice input**. **Expect:** your words appear in the message box. Nothing is sent yet.
- [ ] Start dictation, stay silent, stop. **Expect:** **No speech was detected.** No invented words.
- [ ] Start dictation, then press and hold the stop button. **Expect:** cancelled. The message box is unchanged.
- [ ] Start dictation, press Home, come back after 10 seconds. **Expect:** the app is usable and the microphone is not still recording. Write down what happened to the words.
- [ ] Go back to **Chats** and tap the microphone beside **Start a session**. **Expect:** a new chat opens and listens at once. Stop it and go back.
- [ ] Send a task that takes a minute, then tap **Stop agent** (leave the message box empty). **Expect:** the run stops.

## Groq key, keyboard and Full Access (8 min)

Do the voice checks above first: they are for voice typing through your gate, without your own key.

- [ ] Without a key and signed out of the website (iOS 26 or later), dictate one sentence in **Dictation > Try it**. **Expect:** iOS asks for nothing but the microphone, and your words appear, written by Apple's built-in dictation. Sign in again.
- [ ] Open **Dictation**. **Expect:** **Setup** lists **Groq key**, **Microphone** and **Keyboard**, and the key card says that until there is a key tones and **Dictate** in the keyboard stay off.
- [ ] Type a wrong key and tap **Save key**. **Expect:** it is refused.
- [ ] Paste your key and tap **Save key**. **Expect:** **Groq key** is ticked.
- [ ] Settings > Apps > MeshRouter > Keyboards. Turn on **MeshRouter**, but leave **Allow Full Access** off. In Notes, hold the globe key and pick **MeshRouter**.
      **Expect:** the keys, and no card. Type a sentence: letters and suggestions work. Then tap the microphone. **Expect:** **To dictate, turn on Full Access: Settings > General > Keyboard > Keyboards > MeshRouter.** Follow that path. Write down if it is wrong.
- [ ] Turn on **Allow Full Access**. **Expect:** iOS warns that the keyboard can see what you type. Allow it.
- [ ] In Notes with the MeshRouter keyboard, tap the microphone, say a sentence, tap **Done**. **Expect:** **Listening**, then **Writing…**, then your words at the cursor. The orange dot goes out.
- [ ] Tap **Undo**. **Expect:** the text just inserted goes away.
- [ ] Tap the microphone, then **Cancel**. **Expect:** nothing is inserted.
- [ ] Turn on Airplane Mode and dictate. **Expect:** **No internet. Your recording is kept.** Turn it off and tap **Retry**. **Expect:** your words.
- [ ] Dictate again, and while it says **Writing…** tap the keyboard button above the keys and type. **Expect:** **Writing…** stays above the keys and the text goes in at the cursor.
- [ ] In the app, dictate into a message box. **Expect:** your words, now written down with your own key.
- [ ] In **Dictation**, tap **Remove key**, then **Remove**. In Notes, tap the microphone. **Expect:** **Add your Groq key in MeshRouter > Dictation.** Add the key again.

## Keyboard typing (8 min)

Use the MeshRouter keyboard in Notes, then Safari and Messages. Keep Apple's keyboard at hand to compare.

- [ ] Look at it upright and sideways, light and dark. **Expect:** the height and side margins fit iOS's glass, and nothing is cut. Write down how the dark colours differ from Apple's.
- [ ] Type fast, also on the left and right edge keys (**q**, **p**, **a**, **l**). **Expect:** they answer at once, with a pop-up over the key.
- [ ] Hold **e**, slide to an accent, lift. **Expect:** that accent. Tap **123**, **#+=**, **ABC** and the emoji key. **Expect:** each page, and recent emoji after you used one.
- [ ] Type **teh** and a space. **Expect:** **the**. Delete once. **Expect:** **teh**.
- [ ] Slide over the letters for a few words. **Expect:** the words, or a close guess above the keys. Write down how it feels.
- [ ] Type two spaces after a word. **Expect:** a full stop. Shift twice. **Expect:** caps lock.
- [ ] Hold **space** and slide, also over emoji. **Expect:** the cursor moves one sign at a time. Hold delete. **Expect:** it speeds up.
- [ ] Turn **Clicks** on in iOS and **Haptics** on under the gear, with Full Access on and off. **Expect:** write down what you hear and feel each time.
- [ ] Open a web address, an email, a search and a number field. **Expect:** the matching keys and return key. In a password or phone-number field, **expect:** Apple's keyboard.
- [ ] Without a key: choose **Casual** while a key is saved, then choose **On this iPhone**, remove the key and turn Apple Intelligence off. Open the keyboard on an empty line. **Expect:** the pill says **Clean**. Tap it: **Casual**, **Short** and **My own instructions** are dimmed, and a line says what they need. Say "Meet on Thursday, no, Wednesday". **Expect:** "Meet on Wednesday."
- [ ] With **On this iPhone** chosen and the model loaded, type while it writes. **Expect:** the keyboard stays. It needs 131 MB of memory; write down if iOS closes it.
- [ ] Turn on VoiceOver and type a word. **Expect:** each key is named, and typing works. Turn VoiceOver off.

## Long chats (2 min)

- [ ] Open the long chat. **Expect:** it opens at the newest message within a few seconds.
- [ ] Scroll up fast to the top. Tap **Load earlier activity** if it shows. **Expect:** older messages appear and your place does not jump.
- [ ] Tap **Scroll to end**. **Expect:** back at the newest message.
- [ ] Tap the message box and type three lines. **Expect:** the keyboard does not cover the text or the Send button.

## Appearance, text size and VoiceOver (4 min)

- [ ] Tap the gear tab, then **Appearance**. Under **Color scheme**, choose **Dark**. **Expect:** the app changes to dark colors. Choose **Light**. **Expect:** light colors.
- [ ] Start a new thread on the computer with two API accounts and open the model picker. **Expect:** the two API accounts show different initials and colors. Switch between **Light** and **Dark** in **Appearance**. **Expect:** both marks stay readable and different from each other.
- [ ] In iOS Settings > Accessibility > Display & Text Size > Larger Text, choose the largest size. Open **Chats**, **Usage**, a chat and **Appearance**. **Expect:** text grows, labels wrap or put their value under them instead of overlapping, and the controls still work.
- [ ] Turn on VoiceOver in iOS Settings > Accessibility. On **Chats** and in a chat, swipe through the controls. **Expect:** each button and tab has a name (for example **Start a session**, **More**, **Stop agent**, **View browser**), a chat row is read as one phrase with its state and project, and a background status line is read as one phrase with its task names. Turn VoiceOver off and put text size back.

## Whole jobs, browser and background work (5 min)

- [ ] From a computer, ask a chat to start two agents that each take a few minutes, then open that chat on the phone. Tap the agent count beside the duration to open **Agents**. **Expect:** **Stop whole job**. Tap it, then confirm **Stop the whole job?** with **Stop**. **Expect:** the lead and its helpers stop.
- [ ] Start a chat that opens a browser page and keeps working. Tap the globe button above the message box. **Expect:** the browser preview opens.
- [ ] Ask the agent to start a background task that takes about a minute and wait for it. **Expect:** the status line says **Waiting on a background task** while it waits. Tap it. **Expect:** **Background work** opens. When the task finishes, **Expect:** the line goes away.

## Switching computers (2 min)

- [ ] Start a new thread on **pc**. **Expect:** it answers from the PC.
- [ ] Open a **mac** thread, then a **pc** thread, then the **mac** one again. **Expect:** each shows its own messages.
- [ ] On **Chats**, tap the row under **Computers** and pick **pc**, then **All computers**. **Expect:** only PC chats, then all.
- [ ] Put the PC to sleep. Wait 30 seconds. Tap the row under **Computers**. **Expect:** **pc** says **Offline**. **mac** still works and PC threads stay in the list.
- [ ] Wake the PC. **Expect:** it reconnects by itself within a minute.

## Network lost and back (2 min)

- [ ] With a chat open, turn on Airplane Mode. **Expect:** **You are offline**. The chat stays readable.
- [ ] Type a message and tap the send button. **Expect:** it is kept or clearly refused. It is never lost silently. Write down which.
- [ ] Turn Airplane Mode off. **Expect:** reconnects without a restart. The message is sent once at most.
- [ ] Start a long task, switch from Wi-Fi to mobile data. **Expect:** the answer keeps coming, with no doubled text.

## App closed and reopened (1 min)

- [ ] Start a long task. Swipe the app away. Wait 30 seconds. Open it. **Expect:** no welcome screen, and the task shows its new progress.
- [ ] Turn on Airplane Mode, swipe the app away, open it. **Expect:** your computers and threads still show, marked offline. Turn Airplane Mode off.

## Sign out and remove (4 min)

- [ ] In Airplane Mode, gear tab, **Account**, **Sign out**. **Expect:** **Couldn't sign out**. You are still signed in.
- [ ] Network on. **Account**, **Sign out**. **Expect:** the welcome screen. No threads show behind it.
- [ ] Swipe the app away and open it. **Expect:** still the welcome screen.
- [ ] Connect again, this time with **Copy code** on the website and **Paste website code** on the phone (open the website in Safari
      on the phone, or use the shared clipboard). **Expect:** the thread list opens.
- [ ] With a chat open on the phone, choose **Remove** next to it in **Devices**. **Expect:** the welcome screen within
      a minute, and no chats behind it. The Watch signs out too.
- [ ] Connect again. Open the Watch app near the phone. **Expect:** it signs in by itself within a minute.
- [ ] On the phone tap **Sign out everywhere**. Reload the browser. **Expect:** the browser is signed out too.

A connected phone stays signed in for 30 days at most, or 14 days without use. A browser stays signed in for 24 hours at most, or
8 hours without use ([limits](../../apps/ai/gate/src/config.ts)). When the time is up the phone shows the
welcome screen but keeps its chats and unsent messages.

Based on [the gate session code](../../apps/ai/meshrouter/apps/mobile/src/gate/session.ts),
[home](../../apps/ai/meshrouter/apps/mobile/src/features/home/HomeScreen.tsx),
[voice input](../../apps/ai/meshrouter/apps/mobile/src/features/voice-input/ComposerDictationControl.tsx) and
[threads](../../apps/ai/meshrouter/apps/mobile/src/features/threads/ThreadComposer.tsx).
These steps were written from the code and not run on a phone.
