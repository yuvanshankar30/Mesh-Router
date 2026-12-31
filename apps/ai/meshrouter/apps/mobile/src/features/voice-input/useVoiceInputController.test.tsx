/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the hook in node: the voice session and controller are the real ones */
import { RegistryContext } from "@effect/atom-react";
import { VoiceTranscriptionError } from "@meshrouter/client-runtime/voice-input";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import { appAtomRegistry } from "../../state/atom-registry";
import { useVoiceInputController } from "./useVoiceInputController";
import { createVoiceInputTarget, VoiceInputSession } from "./voiceInputSession";

const mocks = vi.hoisted(() => ({
  session: null as unknown as VoiceInputSession,
  confirm: vi.fn(async (_request: { title: string; onConfirm: () => void }) => {}),
}));
vi.mock("react-native", () => ({ AccessibilityInfo: { announceForAccessibility: () => {} } }));
vi.mock("expo-audio", () => ({}));
vi.mock("@react-navigation/native", async () => {
  const { useEffect } = await import("react");
  return {
    StackActions: {},
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
    useRoute: () => ({ key: "root", name: "Home" }),
  };
});
vi.mock("../../components/ui/Dialog", () => ({ confirm: mocks.confirm }));
vi.mock("../../lib/rootNavigation", () => ({ rootNavigationRef: {} }));
vi.mock("../../state/new-task-draft-key", () => ({ isNewTaskDraftKey: () => false }));
vi.mock("../issues/issueParams", () => ({ selectedIssueKeyOf: () => null }));
vi.mock("./voiceDestination", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return { prewarmVoiceDestination: () => {}, voicePrewarmConnectionAtom: Atom.make(null) };
});
vi.mock("./VoiceInputProvider", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    voiceInputAvailableAtom: Atom.make(true),
    useGlobalVoiceInput: () => ({
      ...mocks.session.getSnapshot(),
      isAvailable: true,
      isBusy: false,
      session: mocks.session,
    }),
  };
});

let root: Root;
let element: HTMLDivElement;
const deleteRecording = vi.fn();
let failsWith: "transcription-failed" | "nothing-to-write";

function Box(props: { readonly rawAudio?: boolean; readonly ownerKey: string }) {
  const voice = useVoiceInputController({
    ownerKey: props.ownerKey,
    label: "Box",
    draftText: "",
    readDraftMessage: () => "",
    selection: { start: 0, end: 0 },
    onChangeDraftMessage: () => {},
    onChangeSelection: () => {},
    recordingHandler: props.rawAudio ? async () => {} : null,
  });
  return <button onClick={voice.start}>Mic</button>;
}

const settle = () =>
  act(async () => {
    for (let tick = 0; tick < 50; tick++) await Promise.resolve();
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetVoiceInputGlobalsForTests();
  vi.clearAllMocks();
  failsWith = "transcription-failed";
  mocks.session = new VoiceInputSession({
    recorder: {
      uri: "file:///kept.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    canStart: () => true,
    getTranscriber: () => ({
      prepare: async () => ({
        locale: "en-US",
        transcribe: async () => {
          throw new VoiceTranscriptionError({ code: failsWith, message: "No." });
        },
      }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording,
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  });
  element = document.createElement("div");
  root = createRoot(element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  mocks.session.dispose();
  vi.unstubAllGlobals();
});

/** A chat whose dictation failed, then the mic of the box drawn here. */
async function pressWithAKeptRecording(box: { rawAudio?: boolean; ownerKey: string }) {
  await act(async () =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <Box {...box} />
      </RegistryContext>,
    ),
  );
  await act(async () => {
    await mocks.session.start(
      createVoiceInputTarget("chat", () => "", vi.fn(), { start: 0, end: 0 }),
    );
    await mocks.session.controller.stop();
  });
  await settle();
  expect(mocks.session.controller.holdsRecording).toBe(true);
  await act(async () => element.querySelector("button")!.click());
  await settle();
}

it.each([
  ["another box", { ownerKey: "issue" }],
  ["a raw recording in the same box", { ownerKey: "chat", rawAudio: true }],
] as const)("keeps the waiting recording unless told to delete it, from %s", async (_name, box) => {
  await pressWithAKeptRecording(box);
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  expect(mocks.confirm.mock.calls[0]![0].title).toBe(
    "A recording is still waiting. Delete it and start a new one?",
  );
  // Cancel: nothing changed, so the pill still offers Retry.
  expect(mocks.session.getSnapshot().ownerKey).toBe("chat");
  expect(mocks.session.getSnapshot().state.phase).toBe("error");
  expect(mocks.session.controller.holdsRecording).toBe(true);
  expect(deleteRecording).not.toHaveBeenCalled();

  await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
  await settle();
  expect(deleteRecording).toHaveBeenCalledWith("file:///kept.m4a");
  expect(mocks.session.getSnapshot().state.phase).toBe("recording");
});

it("retries the waiting recording of the same box without asking", async () => {
  await pressWithAKeptRecording({ ownerKey: "chat" });
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it.each(["chat", "issue"])(
  "starts anew after everything was taken back, without asking, in %s",
  async (ownerKey) => {
    failsWith = "nothing-to-write";
    await pressWithAKeptRecording({ ownerKey });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(deleteRecording).toHaveBeenCalledWith("file:///kept.m4a");
    expect(mocks.session.getSnapshot().ownerKey).toBe(ownerKey);
    expect(mocks.session.getSnapshot().state.phase).toBe("recording");
  },
);
