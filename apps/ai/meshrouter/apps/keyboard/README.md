# MeshRouter keyboard (iPhone)

A keyboard with a Dictate button and a few basic keys, no letters.

| File                                         | What it does                                                      |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `Sources/KeyboardModel.swift`                | Decides: actions and microphone events in, `KeyboardState` out    |
| `Sources/KeyboardWords.swift`                | Messages and their buttons (English only)                         |
| `Sources/WebRecorder.swift`                  | Records through a small web page (iOS 26 and later)               |
| `Sources/MusicPause.swift`                   | When paused music may go on                                       |
| `Sources/PageHealth.swift`                   | Whether that page is worth keeping                                |
| `Sources/FieldID.swift`                      | Reads the field's identifier without crashing when iOS gives none |
| `Sources/KeyboardView.swift`                 | The screen: sizes, words and motion as decided in `voice-look.md` |
| `Sources/KeyButton.swift`, `LevelView.swift` | Its colours and buttons, and the level line                       |
| `Sources/KeyboardViewController.swift`       | The wiring                                                        |
| `Sources/LocalSpeechBridge.swift`            | Gives the Engine the speech model of `apps/local-speech`          |

`./test.sh` checks the model and the recorder's page on a Mac, with a fake microphone, and the screen's
frames with Mac Catalyst. It needs Node and Xcode.
The web-page method is not documented by Apple. Nothing here has run on a phone yet.

Speech on the iPhone (`PhoneSpeech` in the Engine) loads its model only when it is chosen, downloaded, and iOS
gives the keyboard 131 MB or more. If iOS ends the keyboard twice during the same work, it does not try a third
time by itself. The tests use a fake model.

To check on a phone:

- Speech on the iPhone: the memory limit, the first load, and 5 seconds, 60 seconds, 5 minutes and 20 dictations in
  a row. Debug builds log the memory in use and the limit under `engine`, never the words.

- AirPods: sound within 6 seconds, and a second try works after a first one that failed.
- A field that takes focus by itself and has a bar above the keyboard: go to Apple's keyboard and back, then
  Dictate, then go to Apple's keyboard while it listens. The orange dot must go out.
- Music: goes on about half a second after Done or Cancel, and never by itself long after closing.
- The level line: moves clearly at arm's length, and rests in a quiet room.
- Key clicks, dark fields in a light app, sideways, the largest text and VoiceOver.
- The path in the Full Access message.

## Taking words back

"Meet on Thursday, no, Wednesday" writes only Wednesday. "Scratch that" or "never mind" can take back whole
sentences. If all of it is taken back, nothing is written; **Use plain words** puts in what was said. It needs
clean-up (a Groq key, any tone except Exact words) and works inside one dictation only. The full list of rules is
in the [voice input guide](../../docs/user/voice-input.md#taking-words-back).

The tests use made-up answers. To try it with the real models, run this in Terminal; it asks for your Groq key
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
