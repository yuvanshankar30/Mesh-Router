# MeshRouter for Apple Watch

A SwiftUI app: see your chats, speak a prompt, choose the runner, project, account, model, reasoning,
Ultracode and Fast Mode, read the answer, stop a run. It talks only to the gate (`apps/ai/gate`).

- `Gate.swift`: the calls. `PhoneLink.swift`: sign-in through the iPhone app
  (`apps/mobile/modules/meshrouter-watch`). `Recorder.swift` and `PromptView.swift`: voice.
- The iPhone build includes this app (`apps/mobile/plugins/withWatchApp.cjs`), so installing the
  iPhone app installs it too. `MeshRouterWatch.xcodeproj` builds it alone, for the simulator.
- Debug builds only: `MESHROUTER_GATE_URL` points it at a test gate, `MR_TEST_CODE` with
  `MR_TEST_VERIFIER` signs in without an iPhone, `MR_TEST_RECORDING` replaces the microphone.
- A question or approval from an agent has to be answered on the iPhone or a computer.
- Sign-in through the iPhone and the microphone need a real watch: [`WRIST_TEST.md`](WRIST_TEST.md)
  is a ten-minute test.
