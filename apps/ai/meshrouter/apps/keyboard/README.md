# MeshRouter keyboard (iPhone)

A full keyboard: letters, numbers, symbols and emoji, suggestions, correction and swiping, and a mic that
dictates. Upright it is 260 high (268 on wider iPhones), sideways 196, whatever it shows.

Over the keys is a bar: three suggestions, then the settings button and the white mic. A **Formal** pill (the
tone) stands at its left when a line is empty and while you dictate, with Full Access. Listening, writing,
messages, the six tones and the settings lie over the keys, one at a time.

| File                                                            | What it does                                                           |
| --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `Sources/KeyboardViewController.swift`                          | The wiring                                                             |
| `Sources/KeyboardModel.swift`                                   | Dictation: actions and microphone events in, `KeyboardState` out       |
| `Sources/KeyboardState.swift`, `KeyboardWords.swift`            | That state, its messages and their buttons (English only)              |
| `Sources/TypingModel.swift`, `TypingRules.swift`                | What typing does: shift, capitals, punctuation, correction, swipes     |
| `Sources/TypingStore.swift`, `WordBrain.swift`                  | The keyboard's own settings and learned words; the word engine's calls |
| `Sources/KeyboardParts.swift`, `KeyArea.swift`                  | What the parts say to each other, and the sizes                        |
| `Sources/KeyboardView.swift`                                    | The screen: what lies over the keys, and when touches wait             |
| `Sources/TopBar.swift`                                          | Suggestions, pills, the settings button and the mic                    |
| `Sources/VoiceArea.swift`, `LevelView.swift`                    | Listening, writing, the level line and the cards                       |
| `Sources/TonePanel.swift`, `SettingsPanel.swift`                | The six tones; the switches and Clear Words and Emoji                  |
| `Sources/KeyButton.swift`                                       | Colours and buttons of the bar and what lies over the keys             |
| `Sources/KeyTable.swift`, `TouchTracker.swift`                  | Which keys sit where, and what fingers on them mean                    |
| `Sources/KeySurface.swift`, `KeyFace.swift`, `KeyPaint.swift`   | The keys and their look                                                |
| `Sources/KeyPopups.swift`, `EmojiPage.swift`, `EmojiList.swift` | Key pop-ups and accents, and the emoji page                            |
| `Sources/Typing/`, `Resources/Typing/`                          | The word engine and its word list ([how](Sources/Typing/README.md))    |
| `Sources/WebRecorder.swift`, `Recorder.swift`                   | Records through a small web page (iOS 26 and later)                    |
| `Sources/MusicPause.swift`                                      | When paused music may go on                                            |
| `Sources/PageHealth.swift`                                      | Whether that page is worth keeping                                     |
| `Sources/FieldID.swift`                                         | Reads the field's identifier without crashing when iOS gives none      |
| `Sources/LocalSpeechBridge.swift`                               | Gives the Engine the speech model of `apps/local-speech`               |

`./test.sh` checks typing, the model and the recorder's page on a Mac, with a fake microphone, and the screen
with Mac Catalyst. It needs Node and Xcode. With `KEYBOARD_PICTURES=/some/folder` it also draws every state of
the keyboard, light and dark, into that folder. The web-page method is not documented by Apple. Nothing here has
run on a phone yet.

## Typing

Typing, swiping, suggestions, emoji and the settings work without Full Access, a key or the internet. Dictation
needs Full Access, and a Groq key or the speech model. Clicks and haptics may be silent without Full Access.

What is typed never leaves the phone and is never logged. A word is learned only when you keep it where the
keyboard wanted to correct it. Learned words, recent emoji and their skin tones stay in the keyboard's own
storage, not shared with the app. **Clear Words and Emoji** in the keyboard's settings removes them. Words are
English only.

## Data

| What       | Where it comes from                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Word list  | A changed copy of [SCOWL](https://www.npmjs.com/package/wordlist-english) (wordlist-english 1.2.1), with our own lists in `scripts/typing`. Its notices are in `licenses/SCOWL.txt`, inside the word file and in the app's licence list |
| Emoji list | [emojibase](https://github.com/milesj/emojibase) 18.0.0, made into `Sources/EmojiList.swift`                                                                                                                                            |

Apple's keyboard code is closed. Nothing here is copied from it or uses a private API; only its sizes were
measured from pictures. No code is taken from other keyboards.

## Dictation

Speech on the iPhone (`PhoneSpeech` in the Engine) loads its model only when it is chosen, downloaded, and iOS
gives the keyboard 131 MB or more. It loads as the finger lands on the mic, or when a kept recording is written,
never for typing: opening the keyboard or choosing a tone only opens the line to Groq, if the next dictation needs
it. If iOS ends the keyboard twice during the same work, it does not try a third time by itself. The tests use a
fake model.

To check on a phone:

- Speech on the iPhone: the memory limit, the first load, and 5 seconds, 60 seconds, 5 minutes and 20 dictations in
  a row. Debug builds log the memory in use and the limit under `engine`, never the words.

- Height and side margins, upright and sideways, and the dark colours beside Apple's keyboard.
- The left and right edge keys answer at once.
- AirPods: sound within 6 seconds, and a second try works after a first one that failed.
- A field that takes focus by itself and has a bar above the keyboard: go to Apple's keyboard and back, then
  tap the mic, then go to Apple's keyboard while it listens. The orange dot must go out.
- Music: goes on about half a second after Done or Cancel, and never by itself long after closing.
- The level line: moves clearly at arm's length, and rests in a quiet room.
- Key clicks and haptics with and without Full Access, dark fields in a light app, sideways, the largest text and
  VoiceOver.
- The path in the Full Access message.

## Tones without a key

With a Groq key all six tones work. Without one, and with speech on the iPhone, the Engine writes them there:

| Tone                | Without a key                                                                    |
| ------------------- | -------------------------------------------------------------------------------- |
| Clean, Formal       | Fixed rules (`DictationRules`), on every iPhone                                  |
| Exact words         | What was heard                                                                   |
| Casual, Short       | The rules, then Apple's text model: iOS 27.2 or later with Apple Intelligence on |
| My own instructions | Not possible                                                                     |

The Engine says which tones work now (`DictationWriting.tones`) and what stands in the way of Casual and Short
(`toneObstacle`): no Apple Intelligence, a language that Apple's model doesn't know, or iOS having ended the
keyboard over the model twice, which turns them off for a day. Tones that don't work are dimmed and say what they need. A
saved tone that doesn't work stays saved and keeps its mark, and writes like Clean: the pill then says **Clean**,
and the settings say why. With Groq chosen and no key, no tone works and the keyboard can't dictate.

## Taking words back

"Meet on Thursday, no, Wednesday" writes "Meet on Wednesday". "Scratch that" or "never mind" can take back whole
sentences. If all of it is taken back, nothing is written; **Use plain words** puts in what was said. It works in
every tone except Exact words, inside one dictation only. With a key Groq does it. Without one, or when Groq
fails, rules on the iPhone do; when they are not sure, they leave the words as said. The full list of rules is in
the [voice input guide](../../docs/user/voice-input.md#taking-words-back).

The tests use made-up answers. To try it with the real models of Groq, run this in Terminal; it asks for your Groq key
with hidden typing, keeps it only in memory, and takes a few minutes, because it keeps to Groq's limits:

    ../mobile/modules/meshrouter-dictation/tests/live.sh

`--rehearse` runs it without a key or network.

## English word lists

The typing engine uses modified SCOWL lists from wordlist-english 1.2.1.
[Full SCOWL, WordNet, UKACD, VarCon and Ispell notices](Sources/Typing/README.md#notices-from-copyright)
are also included in the keyboard’s English data file.

**UK Advanced Cryptics Dictionary (UKACD)**

**Copyright (c) J Ross Beresford 1993-1999. All Rights Reserved.**

## Copied work

The app lists each of these from `third-party-licenses.config.json`. All MIT.

| Project                                                                         | Copyright                    | What came from it                                                     |
| ------------------------------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------- |
| [FreeFlow](https://github.com/zachlatta/freeflow)                               | (c) 2026 Zach Latta          | The clean-up prompt, stock phrases and limit memory (shared engine)   |
| [FreePhoneWisprFlow](https://github.com/anikethmalipeddi/FreePhoneWisprFlow)    | (c) 2026 Aniketh Malipeddi   | The web recorder and its page                                         |
| [parakeet-keyboard](https://github.com/tgrozier25/parakeet-keyboard)            | (c) 2026 Timothy Grozier     | Recording through a web view                                          |
| [ios-keyboard-dictation](https://github.com/stephancill/ios-keyboard-dictation) | (c) 2026 Stephan Cilliers    | Turning off an abandoned microphone                                   |
| [OpenWhispr](https://github.com/OpenWhispr/openwhispr)                          | (c) 2024 OpenWhispr Team     | Letting paused music go on                                            |
| [Hex](https://github.com/anomalyco/hex)                                         | (c) 2026 Christopher Langton | Waiting for the last block, Lockdown Mode, the input view that clicks |
| [emojibase](https://github.com/milesj/emojibase)                                | (c) 2017-2019 Miles Johnson  | The emoji list                                                        |

The MIT License, for each of the above:

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
