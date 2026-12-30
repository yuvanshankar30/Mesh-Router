# MeshRouter for Apple Watch

A SwiftUI app: see your chats, speak a prompt, choose the runner, project, account, model, reasoning,
Ultracode and Fast Mode, read the answer, stop a run, see how many agents of a chat's job are
running and stop them. It talks to the gate (`apps/ai/gate`), and to Groq through the shared
dictation engine when it has the person's Groq key.

- `Gate.swift`: the calls. `PhoneLink.swift`: sign-in, and the dictation key and settings, through
  the iPhone app (`apps/mobile/modules/meshrouter-watch`). `Recorder.swift` and `PromptView.swift`:
  voice. `Dictation.swift`: the Watch's copy of the key and settings, the tone name and plain-words
  notice on the prompt screen, and the shared engine with a key or the gate without one.
- The dictation engine is compiled into the Watch app from
  `apps/mobile/modules/meshrouter-dictation/ios/Engine`, not imported as a module. The Watch keeps
  its own copy of the key in its Keychain. Only `removed` from the iPhone deletes it; an unreadable
  key, an unknown answer or no answer keeps it. The Watch has no Insert last, so the saved last text
  is let go once it is on the screen.
  The Watch keeps no history, whatever the iPhone's setting.
- The Watch asks the iPhone for the key when the app becomes active, when the iPhone comes into reach,
  and before a dictation without a key (waiting 2 seconds at most).
- A chat opened again, and a new chat on a computer asked before, show what it last answered (the
  chat, its accounts) at once while the Watch asks again. That is kept in memory only.
- A dictation that fails keeps its one sound for Try again. It is deleted when the text arrives, on
  Speak again, on leaving the screen, and at app start. With text already typed, Send stays first and
  Write down again adds to it.
- A recording stops after 295 seconds, or when something cuts it off, and is written down. The audio
  background mode is there so a lowered wrist does not cut it; that still has to be proven on a Watch.
- Signing out or losing the session clears chats, saved choices, the key, settings, last text
  and sound. The watch checks the session before showing cached chats at launch.
- The iPhone build includes this app (`apps/mobile/plugins/withWatchApp.cjs`), so installing the
  iPhone app installs it too. `MeshRouterWatch.xcodeproj` builds it alone, for the simulator.
- The site address is set at build time: the iPhone build passes `MESHROUTER_GATE_URL` to the watch
  app. Built alone, it uses the `MESHROUTER_GATE_URL` build setting of the Xcode project. The Watch
  app needs a website: with the example address it says so and sends nothing.
- Debug builds only: `MESHROUTER_GATE_URL` points it at a test gate, `MR_TEST_CODE` with
  `MR_TEST_VERIFIER` signs in without an iPhone, `MR_TEST_RECORDING` replaces the microphone.
- A question or approval from an agent has to be answered on the iPhone or a computer.
- `./test.sh` checks sign-in, a silent iPhone, the gate's answers, sending, stopping, a lost
  connection and dictation (the iPhone's answers, the key kept or deleted, the engine with a key and
  the gate without one, the tone name and the plain-words notice) on a Mac, with no watch or gate.
  `checks.sh apple`, at the root of the repo, runs it with the Mac and iPhone checks.
