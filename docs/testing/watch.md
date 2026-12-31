# Apple Watch test (25 minutes)

Use a real Apple Watch (watchOS 10 or later) with its iPhone. Tick each box only when you see the result.

## Before you start (not part of the 25 minutes)

- [ ] **Set your gate address.** Set `origin` in `apps/ai/settings.json`, or `MESHROUTER_GATE_URL` without
      that file, before building the iPhone app. The watch app gets the same address. Do not write your
      address into the code.
- [ ] Install the iPhone app. The watch app is [built into it](../../apps/ai/meshrouter/apps/mobile/plugins/withWatchApp.cjs).
- [ ] Connect the iPhone with a code from your website. Both computers are on, with a project and a signed-in AI account.
- [ ] You have your own Groq key from console.groq.com, not added on the iPhone yet. Voice typing is set up on the gate.

## A computer added on the iPhone, without a website (4 min)

Do this first, on an iPhone that is not connected to a website.

- [ ] Open MeshRouter on the watch. **Expect:** **Add a computer in MeshRouter on your iPhone. It shows here by itself.**
- [ ] On the iPhone, [add a computer](iphone.md#a-computer-added-on-the-iphone-without-a-website-3-min), with the watch nearby. **Expect:** the watch shows its chats by itself.
- [ ] Open a chat, reply, then stop a long reply. **Expect:** both work.
- [ ] Switch the iPhone off, watch on the same Wi-Fi as the computer. Pull the list to refresh. **Expect:** it still lists and sends. Switch the iPhone on.
- [ ] On the computer, remove the **Apple Watch** device. Open the iPhone app, then the watch. **Expect:** the watch says **This Watch was removed from NAME.** with the computer's name, its chats are gone, and no new **Apple Watch** device shows on the computer.
- [ ] Remove the computer on the iPhone and add it again. **Expect:** the watch shows its chats again.
- [ ] Remove the computer on the iPhone. **Expect:** it and its chats leave the watch.

## One computer added both ways (1 min)

- [ ] With the iPhone connected to your website, also add one of its computers by address. **Expect:** the watch lists that computer's chats once, and **Runner** shows it once.

## Sign in (1 min)

- [ ] Open MeshRouter on the iPhone, then on the watch. **Expect:** the watch signs in by itself and shows **New chat** and your chats.
- [ ] If it shows **Open MeshRouter on your iPhone to sign in here.**, tap **Sign in with iPhone**. **Expect:** it signs in.

## New chat by voice (3 min)

- [ ] Tap **New chat**. **Expect:** **Speak**, **Runner** (**PC** or **MacBook**), **Project**, **Account**, **Model**.
- [ ] Change **Runner**. **Expect:** the project and account lists change to that computer's.
- [ ] Tap **Speak**. **Expect:** the watch asks for the microphone the first time, then **Listening** with moving bars.
- [ ] Say "Say hello", tap the red button. **Expect:** **Writing it down…**, then your words with **Send**, **Speak again** and **Edit**.
- [ ] Tap **Send**. **Expect:** the chat opens, shows **Working**, then the answer.
- [ ] Do it again but stay silent. **Expect:** **Didn't hear anything.**

## Read, reply, stop (4 min)

- [ ] Open an older chat. **Expect:** the latest messages. A very long one ends with **Read the rest on your iPhone or computer.**
- [ ] Tap the microphone button (**Reply**), speak, **Send**. **Expect:** your reply and an answer.
- [ ] Send a task that takes a minute, then tap the red stop button. **Expect:** **Working** goes away.
- [ ] From a computer, ask a chat to start two agents that each take a few minutes, and to keep writing itself.
      Open that chat on the watch. **Expect:** **2 agents running** and **Stop agents**.
- [ ] Tap **Stop agents**. **Expect:** **Stop all agents?** and that the chat's own reply keeps going. Tap **Stop**.
      **Expect:** the count goes away, and the chat still shows **Working** and finishes its reply.
- [ ] Tap the sliders button (**Model**), change the model, reply. **Expect:** **Used from your next reply.** and the iPhone shows the new model on that chat.
- [ ] From a computer, make an agent ask for approval. **Expect:** **Needs you** and **Answer this one on your iPhone or computer.**

## Watch dictation with your Groq key (5 min)

The voice checks above are without your own key: the gate writes the words down.

- [ ] On the iPhone, open **Dictation**, save your Groq key and pick the tone **Formal**. Open the Watch app near the iPhone, tap **New chat**, then **Speak**.
      **Expect:** **Listening · Formal**.
- [ ] Say a casual sentence, tap the red button. **Expect:** your words in a formal tone.
- [ ] Switch the iPhone off and dictate on the watch over Wi-Fi. **Expect:** it still writes your words down. Switch the iPhone on.
- [ ] Turn the watch's network off, dictate, stop. **Expect:** **No internet. Try again.** and **Try again**. Turn the network on and tap it.
      **Expect:** your words, without speaking again.
- [ ] Start dictation and lower your wrist for 20 seconds, speaking. Raise it and stop. **Expect:** all your words. Write down what is missing.
- [ ] On the iPhone, remove the key. Open the Watch app near it, then **Speak**. **Expect:** **Listening** with no tone, and your words through the gate.

## Network and computers (2 min)

- [ ] Watch and iPhone both in Airplane Mode, with Wi-Fi off on the watch. Pull the list to refresh. **Expect:** the old list stays, with **No connection. Try again.**
- [ ] Turn the network back on. **Expect:** the error text goes within 30 seconds.
- [ ] Leave the iPhone at home or switched off, watch on Wi-Fi. **Expect:** the watch still lists chats and sends.
- [ ] Put both computers to sleep. **Expect:** **No computer is on.** and **New chat** is greyed out. Wake them.

## Wrist down (1 min)

- [ ] Tap **Speak**, talk, lower your wrist for five seconds, raise it and finish. **Expect:** your words from before and after are there, or a clear message says what went wrong.
- [ ] Send a prompt and lower your wrist at once. Raise it after ten seconds. **Expect:** you are still signed in, and the message was sent once, or the app offers to send it again.

## When the iPhone can't help (3 min)

Tap **Sign out** on the watch first. Tap **Sign in with iPhone** for each line. The watch must never wait forever: it gives up after about 20 seconds.

- [ ] Sign out on the iPhone. **Expect:** **Sign in to MeshRouter on your iPhone first.**
- [ ] Connect the iPhone again, then switch it off. **Expect:** **Open MeshRouter on your iPhone, then try again.**
- [ ] Switch the iPhone on and don't unlock it. **Expect:** the watch signs in, or shows one of those two messages.
- [ ] Unlock the iPhone, lock it again and put it in your pocket. **Expect:** the watch signs in with the iPhone still locked.

## Close, reopen, sign out (2 min)

- [ ] Close the watch app and open it again. **Expect:** chats show at once, no sign-in.
- [ ] Scroll to the bottom and tap **Sign out**. **Expect:** the sign-in screen. It stays signed out after reopening.
- [ ] Tap **Sign in with iPhone** (iPhone app open). **Expect:** signed in.
- [ ] Sign out on the **iPhone**. Within a minute, with the watch app open, **expect:** the watch is signed out too.
- [ ] Leave the watch app open, connect the iPhone again with a code. **Expect:** the watch signs in by itself within a minute.

## Large text and VoiceOver (2 min)

- [ ] On the watch, open Settings > Display & Brightness > Text Size and choose the largest. Open a chat, **New chat** and the list. **Expect:** titles and labels wrap or scroll instead of being cut off, and buttons stay reachable.
- [ ] Turn on VoiceOver. On the list, a chat and the prompt screen, swipe through. **Expect:** a chat row reads as one item with its title and note, listening reads **Listening, tone Formal** or **Listening**, the red stop button is **Done** with the hint **Stops listening and writes it down**, and after dictation VoiceOver reads your words or the problem. Turn VoiceOver off and put text size back.

## After the test

- Open one GitHub issue for each line that failed: what you did, what you saw, the exact message, and the watchOS, iOS and Apple Watch versions.
- The repo is public. Leave out real chats, recordings, email addresses, sign-in codes and device logs, and check screenshots for them too.
- Delete the test chats.

Based on [the watch screens](../../apps/ai/meshrouter/apps/watch/Sources/HomeView.swift),
[the prompt screen](../../apps/ai/meshrouter/apps/watch/Sources/PromptView.swift),
[the chat screen](../../apps/ai/meshrouter/apps/watch/Sources/ChatView.swift) and
[the watch README](../../apps/ai/meshrouter/apps/watch/README.md).
These steps were written from the code and not run on a watch.
