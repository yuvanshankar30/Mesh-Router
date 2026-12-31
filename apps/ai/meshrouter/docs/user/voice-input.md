# Voice input

MeshRouter can type what you say on iPhone and Apple Watch. On iPhone the **MeshRouter** keyboard is a full keyboard with a microphone: you can type and dictate in any app that allows other keyboards. The **Dictation** tab in the app holds setup, your Groq key, tone, words and history. The Watch can dictate into MeshRouter chats.

The app's own microphone button uses [what you chose](#which-speech-to-text-the-apps-microphone-uses): the speech model on the iPhone or your Groq key. With neither, it uses a signed-in website that has a Groq key, and otherwise Apple's built-in dictation. The keyboard needs your Groq key or the speech model. With Groq, the app, keyboard and Watch send speech straight to Groq with your own key, kept in the Keychain. Without a key, the Watch uses MeshRouter's voice typing through the gate, with no tone.

On newer iPhones there is a second choice: a speech model [on the iPhone itself](#speech-to-text-on-this-iphone), without internet or a key. **Speech to text** shows **Groq** until you choose it.

This page covers the iPhone app (iOS 26 or later for dictation in the keyboard) and the Watch. For the Mac app and the website, see [Mac app and website](#mac-app-and-website).

## Before you start

- iPhone on iOS 26 or later to record in the keyboard. On iOS below 26, typing on the keyboard works, and the app's own microphone works with a Groq key or your website's voice typing.
- A Groq key from <https://console.groq.com/keys>. The free plan is fine. Groq keys start with `gsk_`. A key that starts with `xai-` is for xAI's Grok and will not work.
- A free Apple ID install lasts 7 days. Run the install script again before it ends. The app shows **Works until** the earlier date found inside the app and keyboard, with **Run the install script before then.** under it. For the last two days a warning triangle appears before it. After that date it shows **Ended on** that date and **Run the install script again.** The keyboard stops too.

## Set up on iPhone

Open **MeshRouter → Dictation**. The **Setup** card shows **1 of 3** and has three steps: **Groq key**, **Microphone** and **Keyboard**. It ticks each step as you finish it. While there is no key, the key card sits second, below Setup. After saving, it moves below **Language** and becomes the fifth card.

### 1. Groq key

The step says: "Paste it below."

1. Tap **Get a key at console.groq.com**, or open <https://console.groq.com/keys>. Make a key and copy it.
2. Paste it into the **Groq key** field (placeholder `gsk_…`). **Save key** appears when you type; tap it. During the check, the field is empty and off, and **Checking with Groq…** shows in place of the button. The app checks the key with Groq at once and says:
   - "Works. Your key is saved." The key is good.
   - "Groq refused this key. It was not saved." Check that the key is whole and still active in Groq's console. An earlier saved key stays.
   - "That is a key for xAI’s Grok. This app needs a key from console.groq.com." Use a key from Groq, not xAI.
   - "That is not a Groq key. This app needs a key from console.groq.com." Use a key from Groq.
   - "Couldn’t reach Groq. The key is saved, but not checked." The key is kept, but Groq could not be asked. Use it when you have internet, or replace it later.

The key is stored in this iPhone's Keychain and is never shown again. After saving, the key card shows **Groq key** with **Saved**, then **Replace key** and **Remove key**. Tap **Replace key** to enter a new key; **Save key** appears when you type, and **Keep the old key** cancels. **Remove key** deletes any kept recording. With **Groq** chosen under **Speech to text**, dictation in the keyboard stops, and the app's microphone uses your website's voice typing, or Apple's built-in dictation if there is none. With **On this iPhone** chosen, the keyboard and the app keep using the speech model, and the iPhone cleans up the words by itself. Your Watch removes its copy the next time you open MeshRouter there near your iPhone.

If the key can’t be read, the key card shows **Locked** and says: "Your Groq key can’t be read right now. Unlock your iPhone and try again."

Without a key: "Without a key, the app’s mic uses your website’s voice typing. If the website has none or you’re not signed in, it uses Apple’s built-in dictation, which needs iOS 26 or later." and "Until there is a key, tones and Dictate in the keyboard stay off." **Tone** and **Language** are dimmed to 45% and off, each with **Needs your Groq key.** under it. With **On this iPhone** chosen, both work without a key (see [Tones](#tones)), and the key card says "You need no key for this. With one, Groq writes the tones, and your Watch can use it." The card always has the **Groq’s data controls** row; the privacy text and limits sit under it (see [What is sent and where](#what-is-sent-and-where) and [Groq's free limits](#groqs-free-limits)).

### 2. Microphone

The step says: "A keyboard can’t ask for the microphone, so the app has to." Tap **Allow microphone** and allow microphone access. If you refuse, the row changes to **Open Settings**; allow the microphone there.

### 3. Keyboard

The step says: "Open Settings, then Keyboards. Turn on MeshRouter and Allow Full Access. Then come back, hold the globe in the box below, pick MeshRouter and tap the microphone."

1. Tap **Open Settings** and go to **Keyboards** (Settings → General → Keyboard → Keyboards).
2. Turn on **MeshRouter**.
3. Turn on **Allow Full Access**.
4. Come back to MeshRouter.

The app explains Full Access in three paragraphs:

> iOS will warn you that a keyboard with Full Access can see what you type. MeshRouter needs it for the internet and your key.
>
> It sends only your recording, its words and your own tone, language and word settings. Only to Groq, and only for a dictation you started.
>
> What you type stays on this iPhone. The keyboard remembers only words you keep when it wants to correct them, and your recent emoji. You can clear both in its settings.

When clean-up runs, the words heard go back to Groq once more with those settings.

With Full Access off, typing still works, with suggestions, swiping, emoji and the settings. Clicks and haptics may be silent. Tapping the microphone shows: "To dictate, turn on Full Access: Settings > General > Keyboard > Keyboards > MeshRouter."

The last tick in **Setup** appears once the keyboard has run with Full Access. When every step is done, Setup folds to one row: the tick, **Ready** and a chevron. Tap it to unfold the steps again. The **Works until** row stays at the bottom of the card, folded or not.

In **Try it**, tap the text box, hold the globe, choose **MeshRouter**, and tap the microphone. This is how to run the keyboard the first time.

The Setup footer says: "Music pauses while you dictate. Some apps don’t start it again by themselves."

### Language

Choose **Automatic** or one language under **Language**. The footer says: "Choosing one is faster and more accurate."

### Speech to text on this iPhone

**Speech to text** sits above **Tone** and has two choices:

- **Groq** (the default): "Fast. Needs internet and your Groq key."
- **On this iPhone**: "Works without internet or a key. Your recording stays on this iPhone."

To use the second one:

1. Tap **On this iPhone**, then **Download (632 MB)**. It uses Wi-Fi only and needs 2 GB free. Keep MeshRouter open. **Stop** keeps what has arrived, and **Continue** goes on from there. If the download fails or the iPhone is full, **Continue** and **Delete model** show while some of it is here. Groq stays on until the download is done. Then the choice changes by itself only if the keyboard has already measured enough memory (step 2) and the model knows your language. Otherwise the tab says "The model is ready. To use it, choose On this iPhone above."
2. Open the MeshRouter keyboard once. iOS decides how much memory a keyboard may use, and only the keyboard can measure it. If it is under 131 MB, the tab says that the model works in the MeshRouter app but not in the keyboard. Then dictate in the app and tap **Insert last** in the keyboard, or choose Groq.

What is different with this choice:

- The first dictation shows **Getting ready…** for up to a minute. After a new install or an iOS update, the first dictation can take up to two minutes again. You can already talk, and the recording is kept.
- The model leaves memory 30 seconds after your last words in the keyboard and 2 minutes after them in the app, about 5 minutes after it was loaded if no recording follows, and when the keyboard closes or you leave the app. The next dictation loads it again.
- It knows 25 European languages. **Language** lists only those of our languages it knows, so not Japanese, Korean, Chinese, Arabic, Hindi, Turkish, Norwegian, Hebrew, Vietnamese, Thai, Indonesian or Catalan.
- Check numbers and names. In a test on a Mac it once wrote "$100" for "180 dollars".
- Without a Groq key the iPhone cleans up the words itself (see [Tones](#tones)), and nothing leaves it. With a key and a tone, the words go to Groq for the tone, but never the recording. With **Exact words** nothing leaves the iPhone. Without internet the iPhone cleans up the words itself, without the tone, with **Try tone again**.
- In **Words**, lines with "heard = right" always work, and so does saying only the left side: the right side is typed exactly, and nothing is sent. The model itself doesn't read the list. With a key and a tone, the list goes to Groq for clean-up, together with the chosen language.
- Setup has two steps, as the key is not needed.
- The Watch never uses this model. It uses Groq with a key, and MeshRouter's voice typing without one.
- In the app, stay in MeshRouter until the text is there. iOS may stop the model when you go to another app. The recording is kept, so tap **Retry**. This has not yet been checked on a phone.

If iOS stops the model twice in the keyboard, the keyboard does not start it a third time, also after you close and open it. It says: "The model stopped twice. Try again, or choose Groq in MeshRouter > Dictation."

**Storage used** shows what it takes: the model, 632 MB, and the copies iOS makes of it to run it faster. iOS makes one for the app and one for the keyboard, each only where you dictate. After a new install or an iOS update MeshRouter deletes the old copy, so there is never more than one for each. What iOS keeps for its Neural Engine is not counted, and MeshRouter cannot delete it.

**Delete model** frees the space and goes back to Groq, or without a key to what the app's microphone uses then. The app's copy goes at once, and the keyboard's the next time the keyboard opens. An iPhone with too little memory for the model shows the choice dimmed.

The model is Parakeet Ultra by Moondream, based on NVIDIA Parakeet (CC BY 4.0).

## Which speech-to-text the app's microphone uses

This is the microphone in a chat's message box and beside **Start a chat**. MeshRouter decides before each recording, in this order:

1. **On this iPhone** chosen in **Dictation**: the downloaded model, and nothing else. If the model is missing, it says so.
2. A Groq key saved: Groq. If the key can't be read, it says so.
3. No key, but you are signed in to a website that has a Groq key: the website.
4. Otherwise: Apple's built-in dictation.

It never changes to another one during or after a recording. The one exception: if the website failed and you then choose **On this iPhone**, **Retry** uses the downloaded model and sends nothing. When Groq or the downloaded model wrote it, **Retry** follows the **Speech to text** choice you have at that moment. If the website doesn't answer within 2 seconds, for example without internet, Apple's dictation writes that recording. The phone app's **Settings → Voice** says which one is used.

Apple's dictation needs iOS 26 or later and an iPhone that supports it. It runs on the iPhone and asks only for the microphone. It uses the first of your iPhone's languages it knows, not **Dictation → Language**, and has no tones or word list. The first time, iOS may download that language from Apple. If it knows none of your languages, the recording stops with "Voice transcription does not support any of your languages." This has not yet been checked on a phone.

## Type on the keyboard

1. Tap a text field.
2. Press the globe key until **MeshRouter** shows, or hold the globe key and choose it. The globe key returns to Apple's keyboard. On Face ID iPhones, iOS draws its own globe below the keyboard.

It looks and works much like iPhone's keyboard. It is our own: Apple's keyboard cannot be copied, so some details differ.

- Letters, numbers and symbols (**123**, **#+=**, **ABC**) and an emoji page with recent ones and skin tones.
- Shift once for one capital, twice for caps lock. Capitals start by themselves at the start of a sentence, and two spaces type a full stop.
- Hold a letter for accents. Hold **space** and slide to move the cursor sideways. Hold delete to repeat; after two and a half seconds it deletes two words at a time.
- Slide your finger over the letters to write a word (English).
- Three suggestions stand above the keys. A word on a light pill is what **space** will put in place of what you typed. Delete right after that brings your own word back.
- British, American, Canadian and Australian spellings all stay as you type them. Suggestions follow the region of your iPhone's English.
- The keys change for web addresses, email, search and number fields, and the return key says what it does.

Password, PIN and phone-number fields keep iOS's own keyboard. Some apps, such as some banks, block other keyboards. MeshRouter cannot change either.

### Keyboard settings

Tap the gear beside the microphone. The keys become a list; the same button, now showing a keyboard, brings them back. It holds **Tone**, **Auto-Correction**, **Predictive Text**, **Slide to Type**, **Auto-Capitalization**, **“.” Shortcut**, **Smart Punctuation**, **Haptics** (needs Full Access) and **Clear Words and Emoji**.

### What the keyboard remembers

What you type stays on this iPhone and is never logged. The keyboard learns a word only when you keep it: you undo its correction, or tap your own word in quotes. Names and text replacements that iOS gives keyboards are used but not saved. It also keeps your last 30 emoji and the skin tones you picked. All of this is kept only in the keyboard, not in the app. **Clear Words and Emoji** removes it.

## Dictate in any app

1. Tap a text field and choose the **MeshRouter** keyboard.
2. Tap the white microphone above the keys, at the right. It listens as your finger lands. **Starting…** shows until real sound arrives, then **Listening** with a level line and the time, for example **Listening 0:07**. From 4:30 it shows **Listening 4:32 of 5:00**.
3. Tap **Done**. **Writing…** shows, then the text goes in once, with the right space and capital for the text already there. After 3 seconds without a result, **Taking longer than usual** shows. While it is writing, the keyboard button brings the keys back: the bar says **Writing…** and the text still goes in at the cursor, after the word you are typing.

To stop without inserting, tap **Cancel**: while listening it deletes the recording, and while writing it inserts nothing.

The limit is 5 minutes. At the limit it stops and writes what it has. A recording under 0.3 seconds shows nothing; it is treated as a slip and nothing is sent.

The **Formal** pill (or whichever tone you chose) stands at the left above the keys when a line is empty and while you dictate. Tap it for the six tones. In the middle of typing, find it under the gear, as **Tone**. **My own instructions** is shortened to **My own** on the pill. Without a Groq key some tones may be dimmed (see [Tones](#tones)), and a line under them says what they need. If the tone you chose is one of them and speech stays on the iPhone, the pill says **Clean**, because that is how your words are written. With **Groq** chosen and no key, all six are dimmed and dictating needs the key first.

- **Undo** removes only the text just inserted. It goes away as soon as anything else is typed. If the bar is too full, it shows as an arrow.
- **Use plain words** appears beside Undo when clean-up changed your words. It stays as long as Undo shows. If the bar is too full, it shortens to **Plain words**.
- **Insert last** puts in the last finished text that did not go in. It is the way back from a dictation done in the MeshRouter app. A new dictation, in the keyboard or the app, keeps the keyboard's waiting text. If the new text has to wait too, both wait together.
- **Retry** and **Discard** appear on a card when a recording was kept.

Nothing covers the keys when the keyboard opens. A missing key, Full Access off, iOS below 26 or Lockdown Mode show as a card only after you tap the microphone; the keyboard button brings the keys back. A kept recording shows above the keys as **Recording kept**: tap it for its card. If a text is waiting, the iOS below 26, mic did not start and Lockdown Mode cards also offer **Insert last**.

**Recording in the keyboard needs iOS 26 or later.** On iOS below 26 a tap on the microphone says: "This needs iOS 26. Dictate in the MeshRouter app, then tap Insert last."

## Tones

There are six tones, in this order in the tone panel and in **Dictation → Tone**:

1. **Formal** (the default) — "Full sentences. No slang, no contractions, nothing added." It keeps the same meaning, invents no greeting or sign-off, and always cleans, even short texts.
2. **Clean** — "Punctuation, no “um”. Keeps your last version when you correct yourself." It removes "um" and "uh" only when the text is English.
3. **Casual** — "Relaxed wording, same meaning."
4. **Short** — "Fewer words, same meaning."
5. **Exact words** — "Just what you said, without clean-up. Fastest." No clean-up request is sent; you get the words heard, with your word list and the basic fixes.
6. **My own instructions** — "You write how it should sound." Your own style note, up to 1,000 characters. **Start from Clean** copies the Clean wording into the box, and **Save** keeps it. The count "812 of 1,000" shows from 800.

With a key, the Tone footer says: "Used by the keyboard, this app and the Watch."

Without a key, with **On this iPhone** chosen, the iPhone does the clean-up itself:

- **Clean** is done by fixed rules, at once, on every iPhone: it [takes words back](#taking-words-back), writes the [lists and marks](#lists-layout-and-corrections) you say, and removes repeated words and "um".
- **Formal** is the same, and in English also writes contractions and slang out ("don't" to "do not", "gonna" to "going to").
- **Casual** and **Short** need iOS 27.2 or later with Apple Intelligence on. The rules run first, then Apple's text model on the iPhone. A text of more than 160 words, or in a language Apple's model does not know, is written like **Clean**, without a note. If Apple's model is slow or its answer can't be trusted, the text of the rules goes in with a note and **Try tone again**. If iOS ends the keyboard twice in a row while Apple's model works, the keyboard uses only the rules for a day, with the same note. **Try tone again** then asks the model once more. The footer says: "Done on this iPhone, for the keyboard and this app. Long texts write like Clean. My own instructions need a Groq key."
- **My own instructions** needs a Groq key. Until then it is dimmed and writes like **Clean**.
- Without Apple Intelligence, **Casual** and **Short** are dimmed too and write like **Clean**, and the footer says: "Casual and Short need a Groq key, or iOS 27.2 with Apple Intelligence. My own instructions need a Groq key. Until then they write like Clean."

One tone is shared by the keyboard, the app and the Watch. Pick it in **Dictation → Tone**, or in the keyboard with the tone pill or under its gear. The keyboard keeps the tone you chose there.

For **My own instructions**, the fixed rules always come first. The transcript is treated as text to clean, never as an order to follow, and the answer is only the text. Your instructions cannot remove those rules.

If Groq's clean-up is slow, fails, or hits a limit, the words go in as the iPhone's own rules clean them up (here and below, "plain words"), with one of these notes: "Plain words used: clean-up was slow.", "Plain words used: Groq’s limit is reached.", or "Plain words used: clean-up didn’t work." Beside each is **Try tone again**. If clean-up worked but you prefer your own words, tap **Use plain words** beside Undo.

### Lists, layout and corrections

- Say "make a bullet list" or "numbered list", then the items, and you get a list. It must have all your words in your order and nothing else, or the sentence stays as you said it. Without a key, say "first", "second", "third", or pause between the items and say "and" before the last. A sentence about the list, such as "Make a bullet list, with all the bugs, and put it in the readme", stays a sentence.
- An order stays a sentence, so you can dictate it to an AI: "Make a numbered list of bugs and fixes" or "Ask Claude to make a bullet list" is typed as you said it.
- With Groq, a greeting or closing that you say, such as "Hi Dana" or "Best regards", gets its own line. None is added.
- "Comma", "question mark", "new line", "new paragraph" and "dash dash fix" become marks. Without a key this works in English, and the usual words for some of them in German, French and Spanish. A word that only names a mark stays: "trial period" is not a full stop. Without a key, "period" counts only at the end of a sentence in a dictation where you also say another mark.
- In a field whose return key is not the usual one, such as Send, Go or Search, lines are joined into one, because a line break there might send the text.

### Taking words back

Change your mind while you talk, and only your last version is written. "Meet on Thursday, no, Wednesday" writes "Meet on Wednesday".

- Say it as you would to a person: "actually no", "no wait", "I meant", "or rather", "scratch that", "never mind", "forget that", "let me start over". The usual words in German, Spanish, French, Italian, Portuguese, Dutch and Romanian count too. In other languages only small corrections work.
- You can take back a lot, even several sentences, with words such as "never mind" or "scratch that" as a sentence of their own. "No wait" or "go back" takes back one sentence at most. What you did not take back stays.
- Words that only look like it stay: "I actually like it", "no, thank you", "wait for me".
- If you take all of it back, nothing is written. You see "Nothing to write.", and **Use plain words** puts in what you said, until you type or move to another place. If you moved before the answer came, what you said is only in **History**, when that is on. In a long dictation, end with clear words such as "never mind" or "scratch that" as a sentence of their own: "cancel that" or "he said, never mind" at the end may be part of the text, so the plain words go in.
- It works inside one dictation. It never deletes what an earlier dictation wrote.
- It works with any tone except **Exact words**. Without a key, with **On this iPhone**, fixed rules on the iPhone do it. They only take words out, and when they are not sure they leave your words as you said them. That is so after a "not" ("Don't use tabs, no, use spaces"), for "never mind" after a plain statement, and for "delete that" or "ignore that", which may be meant for the reader. "Scratch that" is always clear.
- With a key, Groq does it. When you take something back, the keyboard waits up to 6 seconds for clean-up (longer for long texts). If clean-up is slow, fails or its answer can't be trusted, the iPhone's rules do what they can, with a note and **Try tone again**.
- Both can miss one. Read the text before you send it.

## Words

Add names or terms Groq tends to mishear under **Dictation → Words**, one per line. Tap **Save** when changed. The field's placeholder shows `Kubernetes` and `cooper netties = Kubernetes`, and its footer says: "One per line. Use “heard = right” for a word it keeps getting wrong. Say only the left side, and the right side is typed exactly."

- `Kubernetes` adds a word.
- `cooper netties = Kubernetes` says that "cooper netties" should be written as "Kubernetes".
- When a whole dictation is only the left side of such a line, the right side is typed exactly as you wrote it, without clean-up. Only a space may be added around it. With `my sign off = Best regards, Sam`, saying "my sign off" types "Best regards, Sam". Capitals, accents and the marks around it don't matter.

The list goes with each dictation to Groq and applies to every tone. A right side with a comma or more than 4 words, such as a sign-off or an address, is not sent as a word to spell, but it goes to clean-up when you say its left side inside a sentence. Keep it short: Groq allows about 224 tokens for it when it writes down your speech, and MeshRouter sends at most 2,000 bytes of it with clean-up.

## History

**Dictation → History** keeps the last 50 texts on this iPhone, with no sound. It is off until you turn on **Save history**, whose second line says "The last 50 texts, only on this iPhone. No sound." With it on, each text is shown with its time; tap a text to open a menu with **Copy** and **Delete**, and **Copy original words** when clean-up changed what you said. The last row is **Clear all**. With nothing saved, it says "Nothing saved yet." After the first 10 texts, "Show all 37" shows the rest.

Turning history off, or **Clear all**, also deletes the kept recording and the last text. With history off, the footer says: "Without history, only the last text is kept, for up to an hour, for Insert last."

The **kept recording** is a recording whose text has not been saved yet. It is deleted when its text is saved, on **Discard**, when a new dictation starts, when the key is removed, and once it is over an hour old. The hour is checked the next time the keyboard or app opens.

## Try it

**Dictation → Try it** has a text box whose placeholder says "Tap the mic and talk, or try the keyboard here.", its own microphone button, a copy button (shown only with text, and a checkmark for 2 seconds after copying), and the status "Preparing" or "Transcribing" while it works. After a dictation it shows **What was heard** (the plain words before clean-up) and the time on the right, for example "1.2 s". If plain words were used, the plain-words note is the last line. Errors show once. Use it to test a tone, a word or your connection.

## The Watch

On Apple Watch, open a MeshRouter chat and use its voice prompt. It uses the same key and tone as the iPhone, but never the speech model on the iPhone.

- While listening, the line says **Listening · Formal**, with the current tone in place of **Formal**; **My own instructions** appears as **My own**. Without a key it says **Listening**.
- After you tap the stop button, it shows **Writing it down…**; after 3 seconds it shows **Taking longer than usual**. Then check and edit the text. If plain words were used, a note below the text says "Plain words used: clean-up was slow."
- The buttons are **Send**, **Speak again** and **Edit**. After a failure that may pass, **Try again** writes down the same recording; with text already there the button is **Write down again** and adds to it. A recording stops just before 5 minutes. Signing out removes the key, tone and last text from the Watch. Problems show above **Send** as: "Didn’t hear anything." / "No internet. Try again." / "The connection broke. Try another network." / "Groq blocked this. Turn off your VPN or check your key’s permissions." / "Groq took too long. Try again." / "Groq’s limit is reached. Try again in 3 min." / "Groq refused your key. Replace it in MeshRouter on your iPhone." / "That didn’t work. Try again."
- The key and tone come from the iPhone. The Watch asks the phone through Apple's phone link when it opens near the phone. It keeps its own copy in the Watch Keychain, so it also works away from the phone on Wi-Fi or mobile data.
- If the Watch app ends after you tapped stop but before the text came, or you close the prompt after a failure that may pass, the next voice prompt says "Your last recording wasn’t written down." with **Write it down** and **Discard**. It is kept for up to an hour, and nothing is sent to a chat until you tap **Send**.
- A changed tone reaches the Watch the next time it opens near the phone.
- The Watch can dictate into MeshRouter chats only, not into other Watch apps. watchOS has no custom keyboards; other apps keep Apple's own dictation.
- If you remove the key on the iPhone, the Watch deletes its copy the next time it opens near the phone. If the phone restarted and has not been unlocked yet, the Watch keeps its copy and can still dictate.
- With no key, the Watch uses MeshRouter's voice typing through the gate, as before.

## What is sent and where

With a key, the iPhone app, the keyboard and the Watch send data straight to Groq with your key. MeshRouter's gate and computer are not in the path.

For each dictation:

- the recording goes to Groq to turn speech into text;
- the words heard go back to Groq for clean-up in every tone except **Exact words**;
- your tone, language and word settings go with them.

The keyboard sends only the recording, the words heard and your tone, language and word settings. Only to Groq, and only for a dictation you started. Text beside the cursor is used only to get the space and capital letter right; it never leaves the iPhone.

Your key is stored in this iPhone's Keychain. Only MeshRouter and its keyboard can read it, and it is not copied to another iPhone through a backup. The Watch keeps its own copy in its Keychain. After saving, the app never shows it again. It is never put in settings files, web addresses, logs or error text. It goes only to Groq's API, and redirects are refused.

The key card says: "Your recording, its words and your tone, language and word settings go straight to Groq. Groq may keep some for up to 30 days to fix faults or check abuse." Its **Groq’s data controls** row opens [Groq's data controls](https://console.groq.com/docs/your-data), where you can switch that off.

The last text, kept recording and history are files on this iPhone. MeshRouter marks them not to be backed up and protects them until the first unlock after a restart. The backup behaviour has not yet been checked on a phone.

With speech [on this iPhone](#speech-to-text-on-this-iphone), the recording stays on the iPhone. Only the words and your tone, language and word settings go to Groq, and only with a key and a tone other than **Exact words**. Without a key, nothing is sent: the rules and Apple's text model run on the iPhone. The model comes once from huggingface.co, which sees your internet address, but nothing you say.

Without a key, and without **On this iPhone**:

- The app's own microphone button uses your website's voice typing through the gate, without tone. If the website has none or you are not signed in, it uses Apple's built-in dictation, and the recording stays on the iPhone.
- Dictation in the keyboard stays off.
- The Watch uses the gate as before.
- The gate's Groq key is a server secret. It is never sent to your phone or Watch.

Mac and web stay as they were. A recording attached as **Raw audio** is not dictation and skips this engine.

## Groq's free limits

The limits text under the key card says: "Groq’s free plan allows 10 requests a minute and 100 a day, and 30 minutes of sound an hour and 2 hours a day, for your whole Groq account."

The limits apply to the whole Groq account. Other apps or devices using the same key share them. The first limit reached counts.

- Requests, for each model: 10 a minute and 100 a day.
- Sound, for each speech model: 1,800 seconds (30 minutes) an hour and 7,200 seconds (2 hours) a day.

In dictations that is about 100 a day, then up to 100 more on the second speech model; and six 5-minute dictations an hour, 24 a day.

MeshRouter remembers how long a limit lasts, and asks the other model first until then. When a speech limit is hit, speech tries the second speech model first. When clean-up hits a limit, it tries the second text model, then uses the words as the iPhone's rules clean them up, with the notice "Plain words used: Groq’s limit is reached." If the speech models are all used up, the keyboard shows "Groq’s limit is reached. Try again in 3 min." (or "Try again later." when Groq gives no time), then "Your recording is kept." with **Retry** and **Discard**. This version does not fall back to Apple's on-phone speech.

All-day use probably needs Groq's paid plan. Current limits and prices are on Groq's pages: <https://console.groq.com/docs/rate-limits>.

## When something goes wrong

### The microphone does not start, or iOS is below 26

Recording in a keyboard needs iOS 26 or later. On iOS below 26 a tap on the microphone shows: "This needs iOS 26. Dictate in the MeshRouter app, then tap Insert last."

On iOS 26 and later, if no real sound arrives within 3 seconds (6 with a Bluetooth microphone such as AirPods), the keyboard says: "The mic didn’t start. Dictate in the MeshRouter app, then tap Insert last." with **Try again**. If a text is waiting, the card also offers **Insert last**.

Either way:

1. Open **MeshRouter → Dictation → Try it** and dictate there with the microphone button.
2. Go back to the text field, open the MeshRouter keyboard, and tap **Insert last**.

This version has no background recording session, and the keyboard cannot open MeshRouter for you.

### Other problems

| What happened                                                                           | What MeshRouter does                                                                                                                                                                                                                                                        | What to do                                                                            |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| No Groq key saved                                                                       | The app's mic uses the speech model if chosen, else your website's voice typing, or Apple's built-in dictation. Dictation in the keyboard stays off without the model. A tap on its microphone shows "Add your Groq key in MeshRouter > Dictation."                         | Save your key or choose the model in **Dictation**.                                   |
| Groq refuses the key                                                                    | The key card says "Groq refused this key. It was not saved." The keyboard says "Groq refused your key. Replace it in MeshRouter > Dictation." A refused key never switches quietly to the gate.                                                                             | Replace the key in **Dictation**.                                                     |
| The key cannot be read                                                                  | In the app, the key card shows **Locked** and says "Your Groq key can’t be read right now. Unlock your iPhone and try again." The keyboard says "Your Groq key can’t be read yet. Unlock your iPhone, then try again." with **Try again**. This can happen after a restart. | Unlock the iPhone and try again.                                                      |
| No internet                                                                             | The keyboard says "No internet. Your recording is kept." with **Retry** and **Discard**. In the app: **No internet. Try again.**                                                                                                                                            | Check the connection and tap **Retry**, or **Discard**.                               |
| The connection to Groq broke twice                                                      | The keyboard says "The connection broke. Try another network. Your recording is kept." with **Retry** and **Discard**. In the app: **The connection broke. Try another network.**                                                                                           | Change between Wi-Fi and mobile data, then tap **Retry**.                             |
| Groq blocks the request                                                                 | The keyboard says "Groq blocked this. Turn off your VPN or check your key. Your recording is kept." with **Retry** and **Discard**. In the app: **Groq blocked this. Turn off your VPN or check your key’s permissions.**                                                   | Turn off the VPN, or allow the speech models for your key at Groq.                    |
| Groq is slow                                                                            | After 3 seconds the bar says "Taking longer than usual"; **Cancel** stays. Speech has a hard time limit, then one retry on a new connection. If it still fails, the keyboard says "Groq took too long. Your recording is kept." with **Retry** and **Discard**.             | Wait, tap **Cancel**, or use **Retry**. It never hangs.                               |
| A dictation fails                                                                       | The keyboard says "That didn’t work. Your recording is kept." with **Retry** and **Discard**.                                                                                                                                                                               | Tap **Retry**, or **Discard**.                                                        |
| Nothing was heard                                                                       | The keyboard says "Didn’t hear anything." with **Send anyway** and **Discard**. The recording is kept.                                                                                                                                                                      | Tap **Send anyway** for a quiet whisper, or **Discard**.                              |
| Very short sound                                                                        | Under 0.3 seconds is a slip. Nothing is sent and no card shows.                                                                                                                                                                                                             | Hold on a little longer.                                                              |
| Clean-up is slow, fails, or hits a limit                                                | The plain words go in with "Plain words used: clean-up was slow.", "Plain words used: Groq’s limit is reached.", or "Plain words used: clean-up didn’t work." Beside it: **Try tone again** (**Try again** where the bar is narrow).                                        | Keep the plain words, tap **Try tone again**, or tap **Use plain words** beside Undo. |
| Keyboard closed, phone locked, or another app opened while listening                    | The microphone turns off at once. The sound is kept. Nothing is sent. Next time the MeshRouter keyboard opens, it shows **Recording kept**; its card says "You were cut off at 0:45." with **Discard** and **Write it**, with the real time.                                | Tap **Recording kept**, then **Write it** or **Discard**.                             |
| Keyboard closed while writing                                                           | The request goes on only if iOS allows it. This is not promised. The sound stays until the text is saved. Next time a MeshRouter keyboard opens, MeshRouter finishes it. The text waits under **Insert last** and is never pasted by itself.                                | Open the keyboard again and tap **Insert last**.                                      |
| Cursor moved to another field while writing                                             | The text waits under **Insert last**.                                                                                                                                                                                                                                       | Go back to the field and tap **Insert last**.                                         |
| Another sound cuts in (alarm, Siri, notification), or 6 seconds pass without sound data | Stops and writes what was heard.                                                                                                                                                                                                                                            | Check the text. Use **Undo** if needed.                                               |
| Phone call                                                                              | The card says "You can’t dictate during a call." with **Try again**. Nothing is recorded.                                                                                                                                                                                   | Try again after the call.                                                             |
| Lockdown Mode                                                                           | "Lockdown Mode blocks the mic here. Use the MeshRouter app, then tap Insert last." If a text is waiting, the card also offers **Insert last**.                                                                                                                              | Typing still works. Dictate in the MeshRouter app, or turn Lockdown Mode off.         |
| Full Access is off                                                                      | Typing still works. A tap on the microphone shows "To dictate, turn on Full Access: Settings > General > Keyboard > Keyboards > MeshRouter."                                                                                                                                | Turn on **Allow Full Access**.                                                        |
| Microphone access is off for MeshRouter                                                 | "The mic is off for MeshRouter. Turn it on in MeshRouter > Dictation." with **Try again**.                                                                                                                                                                                  | Turn on microphone access in **Dictation**.                                           |
| Password, PIN or phone-number field                                                     | iOS shows its own keyboard. Some apps block other keyboards.                                                                                                                                                                                                                | Use Apple's keyboard in those fields. MeshRouter cannot change this.                  |
| Groq's speech limit is reached                                                          | It tries the other speech model. If all are used up: "Groq’s limit is reached. Try again in 3 min." (or "Try again later."), then "Your recording is kept." with **Retry** and **Discard**.                                                                                 | Wait the time shown.                                                                  |
| Music does not start again                                                              | "Music pauses while you dictate. Some apps don’t start it again by themselves."                                                                                                                                                                                             | Start the music again yourself.                                                       |
| Install ended (free Apple ID)                                                           | **Ended on** that date, with "Run the install script again." The keyboard stops too.                                                                                                                                                                                        | Run the install script again.                                                         |
| Watch microphone is not allowed                                                         | **Allow the microphone for MeshRouter in Settings, or type here.**                                                                                                                                                                                                          | Allow the microphone on the Watch, or type the message.                               |
| Watch has no key                                                                        | It uses the gate's voice typing, as before.                                                                                                                                                                                                                                 | Save your key on the iPhone and open the Watch app near the phone.                    |

## What is not proven yet

This feature was built and checked with tests and a fake network. At the time of writing it had not been run on a real iPhone or Apple Watch. In particular:

- **Recording in the keyboard.** It uses an undocumented web-page method on iOS 26 and later. It may work, may need fixing on a real phone, and Apple could close the method. The first run shows whether the microphone works.
- **Sharing between the app and keyboard.** A free Apple ID signing the app, the keyboard, the app group and the shared Keychain together is expected but not confirmed. The 7-day limit is Apple's. Run the install script again before it ends.
- **Music.** Pausing is expected. Whether music starts again by itself depends on the app and is not promised.
- **The speech model on a real iPhone.** Its memory in the keyboard, its load times, the space iOS's copies take, and Apple's text model in a keyboard have not been measured.
- **Speed.** Times on a real iPhone keyboard and Watch have not been measured. The app shows the last duration beside **What was heard** in **Try it**. No speed is promised.
- **The Watch.** A real Watch install, recording with the wrist down, and Watch speed are not tested. The Watch has an extra hop through the phone.
- **Backups.** The local text and sound files are marked not to be backed up. Check that mark in a phone backup.
- **Groq counting.** Whether connection warm-up requests without a key count toward Groq's limits is not confirmed.
- **Apple's Full Access warning.** The exact text iOS shows is not confirmed here. Read it on the phone before you turn on **Allow Full Access**.
- **Other iOS versions.** iOS 26 and later is the target. Newer versions have not been tried.

## Not in this version

- No letter keys in the keyboard. Use Apple's keyboard to type.
- No background recording, and the keyboard cannot open the MeshRouter app.
- No Apple on-phone speech in the keyboard or on the Watch. With a Groq key, the app's microphone does not switch to it either. If Groq's limits run out, wait.
- No dictation in password, PIN and phone-number fields.
- No custom keyboard on the Watch. Watch dictation works only in MeshRouter chats.
- No live words while you talk. The text goes in after **Done**.

## Mac app and website

On [your own website](../../../../../docs/guides/web-app.md#voice-typing), also when you open it in the Mac app, voice typing sends the recording through your site to Groq with the site's own key. Without that key, voice typing is unavailable there. **Choose where audio goes** below is for a computer you open directly, such as `pnpm start` on this computer.

Dictate into the composer, citation comments, diff/file annotations, PR comments, and browser annotations. Transcripts land in your draft for review—nothing is sent to an agent until you submit.

### Send a recording

Turn on the phone app's **Settings → Voice → Raw audio** on this device to record a message for a model that accepts audio. Press **Send** while recording to stop and send in one step. To review the recording first, press **Stop**. You can remove it or keep typing. When you send, your text and recording go together in one message. The recording skips transcription and transcript cleanup. Once sent, it stays in the chat for playback.

Dictation is the default. It still applies to other editors and models that don’t advertise audio support. You can also attach an existing `.wav` or `.m4a` file.

- With a ChatGPT sharing connection, Codex uses dictation even when **Raw audio** is on. With a Codex CLI connection, you can send recordings to models that support audio.
- [Antigravity](./providers-antigravity.md#skills-and-attachments) supports WAV and other audio formats up to 20 MiB per file.
- [ACP Registry and local ACP agents](./providers-acp.md) that advertise audio prompts receive up to 10 MiB of WAV audio per message. If FFmpeg is available on the computer, MeshRouter can convert AAC recordings in M4A files to WAV within that limit. Other files remain available by path.

### Choose where audio goes

These destinations apply to dictation. With **Raw audio**, the recording can upload to the chat’s computer as soon as it’s attached. The agent receives it when you send the message.

- When MeshRouter runs on the computer you are using (a browser on `localhost`, or the Mac app showing this Mac), the first microphone press picks that computer, downloads its speech model once, and keeps your audio there. Anywhere else, dictation waits until you choose a destination in the phone app's **Settings → Voice → Transcribe with**, which is also where you change it:
  - **A connected computer**: Sends audio over your authenticated connection to transcribe locally on that computer and discards the audio. Never silently fails over to another computer.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, OpenRouter, ElevenLabs)**: Configure an API key (or [secret reference](./secrets.md)) on a computer to forward recordings to that provider. For OpenRouter you can choose **Sign in with OpenRouter** instead of pasting a key. Dictation starts on a default OpenRouter model; each user can pick another from its live STT catalog in the phone app's **Settings → Voice**, and MeshRouter requests zero data retention.

When a client sends an M4A recording for local transcription, the computer needs FFmpeg on its PATH to decode it. Cloud dictation can forward M4A without FFmpeg.

### Where settings live

To hide the microphone and disable the shortcut, open the phone app's **Settings → Voice**. Set **Transcribe with** to **Off** and turn off **Raw audio**. If you leave **Raw audio** on, you can still record for supported models. Read aloud stays available.

The phone app's **Settings → Voice** shows what most people change: **Transcribe with**, the model in use (with a **Download** button if it isn't on disk yet), **Language**, **Your dictionary**, **Clean up transcripts**, and **Raw audio** (off by default). Everything else is under **Advanced**: Microphone, Recognition, Models, the project dictionary, and cleanup options. Settings search opens **Advanced** for you.

### Set up a local transcription model

The **Model** line downloads the selected model. To pick another, open **Advanced → Models**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced → Recognition**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (transcribes while you record so the text is ready sooner; turn it off if your computer falls behind).
- **Unload now** in **Advanced → Recognition** frees the loaded model from memory while the engine is idle. The model stays downloaded and selected. Hovering over or focusing the microphone can load it again before you record. Choose **Immediately** to skip automatic preloading.

### Dictate and shortcuts

- You can keep typing, paste text, or mention files in the chat composer while you dictate. Cancelling dictation keeps your edits.
- Press the microphone button or `mod+shift+d` to start (`Esc` discards; max recording length: **5 minutes**). While you record, the microphone becomes **Stop**: press it or the shortcut again to put the transcript in your draft without sending.
- Configure tap vs. hold behavior in the phone app's **Settings → Voice → Advanced → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

### Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in the phone app's **Settings → Voice** (device-level) or scoped to a project/environment under **Advanced → Dictionary** (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

### Microphones and testing

- **Microphone priority**: Rank built-in, wired, and Bluetooth devices—MeshRouter uses the first connected device in the list. The list is in the phone app's **Settings → Voice → Advanced → Microphone**.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—it does not work on a plain-HTTP remote address.
