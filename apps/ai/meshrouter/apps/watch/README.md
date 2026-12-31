# MeshRouter for Apple Watch

A SwiftUI app: see your chats, speak a prompt, choose the runner, project, account, model, reasoning,
Ultracode and Fast Mode, read the answer, stop a run, see how many agents of a chat's job are
running and stop them. It needs no website: it asks each computer added to the iPhone by address
itself. With a website it also talks to the gate (`apps/ai/gate`). It talks to Groq through the
shared dictation engine when it has the person's Groq key.

- `Gate.swift`: the calls, and the website's gate. `Direct.swift`: the same calls to a computer
  itself, and the list of those computers. `Model.swift` asks all of them at once and joins the
  lists. A computer that both name (they have a chat in common) shows once, by the way that works. `PhoneLink.swift`: sign-in, the computers, and the dictation key and settings, through the
  iPhone app (`apps/mobile/modules/meshrouter-watch`). `Recorder.swift` and `PromptView.swift`:
  voice. `Dictation.swift`: the Watch's copy of the key and settings, the tone name and plain-words
  notice on the prompt screen, and the shared engine with a key or the gate without one.
- The iPhone makes a separate key for the Watch on each computer added by address. It may only read
  chats and work in them, and shows there as "Apple Watch" under the connected devices. Removed there,
  it stays removed: the iPhone makes a new one only after the computer is removed on it and added
  again. Removing the iPhone there ends the Watch's key too; the iPhone makes a new one once it is
  connected again. One that ends soon is renewed, and the old one runs out by itself. The list
  with the keys comes over Apple's link to the iPhone, never in the application context, and is kept
  in the Watch's Keychain, for that Watch only. The Watch asks for it when the app becomes active and
  when the iPhone comes into reach. No answer, or an unreadable one, keeps what is there.
- A computer removed on the iPhone goes from the Watch with its key, chats and saved choices. The
  iPhone sends only the ids in the application context, so this also arrives when it is away.
- A computer that takes over 4 seconds shows as not answering and does not hold up the others. A
  redirect is not followed, so a key goes only to the computer it is for.
- The Watch must reach the computer's address itself: on the same network, or on Tailscale through
  the iPhone. `Info.plist` allows plain http for local addresses and Tailscale's only. That still has
  to be proven on a Watch.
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
- Signing out of the website or losing its session clears the website's chats and saved choices.
  With no computer from the iPhone left it also clears the key, settings, last text and sound.
  The watch checks the session before showing cached chats at launch.
- The iPhone build includes this app (`apps/mobile/plugins/withWatchApp.cjs`), so installing the
  iPhone app installs it too. `MeshRouterWatch.xcodeproj` builds it alone, for the simulator.
- The site address is set at build time: the iPhone build passes `MESHROUTER_GATE_URL` to the watch
  app. Built alone, it uses the `MESHROUTER_GATE_URL` build setting of the Xcode project. With the
  example address there is no website, and nothing is sent to it.
- Debug builds only: `MESHROUTER_GATE_URL` points it at a test gate, `MR_TEST_CODE` with
  `MR_TEST_VERIFIER` signs in without an iPhone, `MR_TEST_RECORDING` replaces the microphone.
- A question or approval from an agent has to be answered on the iPhone or a computer.
- `./test.sh` checks the computers from the iPhone (with and without a website, a slow one, a
  refused key, a removed one), sign-in, a silent iPhone, the gate's answers, sending, stopping, a lost
  connection and dictation (the iPhone's answers, the key kept or deleted, the engine with a key and
  the gate without one, the tone name and the plain-words notice) on a Mac, with no watch or gate.
  `checks.sh apple`, at the root of the repo, runs it with the Mac and iPhone checks.
