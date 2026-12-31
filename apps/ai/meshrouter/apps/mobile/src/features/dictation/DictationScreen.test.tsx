/* oxlint-disable meshrouter/no-mock-soup-in-tests -- draws a native screen in node: the dictation hook, voice session and controller are the real ones */
import { RegistryContext } from "@effect/atom-react";
import { VoiceTranscriptionError } from "@meshrouter/client-runtime/voice-input";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import { createFakeMeshRouterDictation } from "../../native/meshrouterDictation.fake";
import type { MeshRouterDictation } from "../../native/meshrouterDictation.types";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { appAtomRegistry } from "../../state/atom-registry";
import { createVoiceInputTarget, VoiceInputSession } from "../voice-input/voiceInputSession";
import { DictationScreen } from "./DictationScreen";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    dictation: null as unknown as MeshRouterDictation,
    session: null as unknown as VoiceInputSession,
    copy: vi.fn(async (_text: string) => true),
    selectTab: vi.fn(),
    alert: vi.fn(),
    confirm: vi.fn(),
    readPermission: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  },
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: () => {} },
  Linking: {},
  Platform: { OS: "ios" },
  View: Children,
  Pressable: Children,
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Children },
  FadeIn: { duration: () => ({ reduceMotion: () => undefined }) },
  ReduceMotion: {},
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", async () => {
  const { useEffect } = await import("react");
  return {
    StackActions: {},
    // A retained tab never blurs, so focus lasts as long as the screen is mounted.
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
    useRoute: () => ({ key: "root", name: "Home" }),
  };
});
vi.mock("expo-audio", () => ({
  getRecordingPermissionsAsync: mocks.readPermission,
  requestRecordingPermissionsAsync: mocks.readPermission,
}));
vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {},
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.copy }));
vi.mock("../../lib/appState", () => ({ subscribeAppActive: () => () => {} }));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    getRootState: () => ({ index: 0, routes: [{ key: "root", name: "Home" }] }),
    dispatch: () => {},
  },
}));
vi.mock("../../state/new-task-draft-key", () => ({ isNewTaskDraftKey: () => false }));
vi.mock("../issues/issueParams", () => ({ selectedIssueKeyOf: () => null }));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => mocks.selectTab,
}));
vi.mock("../../native/meshrouterDictation", () => ({
  get meshrouterDictation() {
    return mocks.dictation;
  },
}));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../voice-input/voiceDestination", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    prewarmVoiceDestination: () => {},
    voicePrewarmConnectionAtom: Atom.make(null),
  };
});
vi.mock("../voice-input/VoiceInputProvider", async () => {
  const { useSyncExternalStore } = await import("react");
  const Atom = await import("effect/reactivity/Atom");
  return {
    voiceInputAtom: Atom.make(() => ({ session: mocks.session })),
    voiceInputAvailableAtom: Atom.make(true),
    useGlobalVoiceInput: () => {
      const session = mocks.session;
      const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
      return {
        ...snapshot,
        ownerFocused: false,
        isAvailable: true,
        isBusy: !["idle", "error"].includes(snapshot.state.phase),
        session,
        stop: () => session.controller.stop(),
        cancel: () => session.cancel(snapshot.ownerKey),
      };
    },
  };
});
vi.mock("../voice-input/ComposerDictationControl", () => ({
  CompactVoiceWaveform: () => null,
  ComposerDictationError: () => null,
  ComposerDictationButton: (props: { disabled?: boolean; onStart: () => void }) => (
    <button disabled={props.disabled} onClick={props.onStart}>
      Mic
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: (props: {
    readOnly?: boolean;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <textarea
      readOnly={props.readOnly}
      value={props.value}
      onChange={(event) => props.onChangeText(event.target.value)}
    />
  ),
  PLAIN_INPUT_CLASS_NAME: "",
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert, confirm: mocks.confirm }));
vi.mock("../../components/ui/IconButton", () => ({ IconButton: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: (props: {
    label: string;
    selected: boolean;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button aria-pressed={props.selected} disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/ListInputRow", () => ({
  ListInputRow: (props: {
    label?: string;
    accessibilityLabel?: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <input
      aria-label={props.label ?? props.accessibilityLabel}
      value={props.value}
      onChange={(event) => props.onChangeText(event.target.value)}
    />
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: (props: { label: string; description?: string; detail?: string }) => (
    <div>
      {props.label} {props.detail} {props.description}
    </div>
  ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: {
    actions: ReadonlyArray<{ id: string; title: string }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
    children?: ReactNode;
  }) => (
    <div>
      {props.children}
      {props.actions.map(({ id, title }) => (
        <button key={id} onClick={() => props.onPressAction({ nativeEvent: { event: id } })}>
          {title}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../components/ui/RowPressable", () => ({
  // Only the Details row is pressed here.
  RowPressable: (props: {
    accessibilityLabel?: string;
    onPress?: () => void;
    children?: ReactNode;
  }) =>
    props.accessibilityLabel === "Details" ? (
      <button onClick={props.onPress}>{props.children}</button>
    ) : (
      props.children
    ),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: (props: {
    title?: string;
    problem?: string;
    footer?: ReactNode;
    children?: ReactNode;
  }) => (
    <section aria-label={props.title}>
      {props.problem}
      {props.children}
      <footer>{props.footer}</footer>
    </section>
  ),
}));
vi.mock("../settings/components/SettingsSelectRow", () => ({ SettingsSelectRow: () => null }));
vi.mock("../settings/components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: (props: { value: boolean; onValueChange: (value: boolean) => void }) => (
    <button onClick={() => props.onValueChange(!props.value)}>Save history</button>
  ),
}));

const TRY_IT = "dictation-try-it";

let root: Root;
let element: HTMLDivElement;
let transcribe: () => Promise<string>;

/** Lets the fakes' promises run out: every one of them settles without a clock. */
const settle = () =>
  act(async () => {
    for (let tick = 0; tick < 50; tick++) await Promise.resolve();
  });

async function draw(tab: { active?: boolean; headerOnly?: boolean } = {}) {
  const active = tab.active ?? true;
  await act(async () =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <NativeWorkspaceTabActivityContext
          value={{ active, isActive: () => active, headerOnly: tab.headerOnly ?? false }}
        >
          <DictationScreen workspace />
        </NativeWorkspaceTabActivityContext>
      </RegistryContext>,
    ),
  );
  await settle();
}

const button = (text: string) =>
  [...element.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === text)!;
const press = async (text: string) => {
  await act(async () => button(text).click());
  await settle();
};
const field = () => element.querySelector("textarea")!;

async function type(label: string, value: string) {
  const input = element.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function typeInTryIt(value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetVoiceInputGlobalsForTests();
  appAtomRegistry.reset();
  vi.clearAllMocks();
  transcribe = async () => "spoken text";
  mocks.dictation = createFakeMeshRouterDictation({}, { key: "saved" });
  mocks.session = new VoiceInputSession({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    canStart: () => true,
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en-US", transcribe: () => transcribe() }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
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

describe("Dictation tab", () => {
  it("shows the pill once another tab is in front, and the pill comes back here", async () => {
    await draw();
    await press("Mic");
    expect(mocks.session.getSnapshot().state.phase).toBe("recording");
    expect(mocks.session.getSnapshot().focusedOwners.has(TRY_IT)).toBe(true);

    await draw({ active: false });
    expect(mocks.session.getSnapshot().focusedOwners.has(TRY_IT)).toBe(false);

    mocks.session.openDraft();
    expect(mocks.selectTab).toHaveBeenCalledWith("dictation");
  });

  it("freezes Try it while recording", async () => {
    await draw();
    expect(field().readOnly).toBe(false);
    await press("Mic");
    expect(field().readOnly).toBe(true);
    await act(async () => mocks.session.controller.stop());
    await settle();
    expect(field().readOnly).toBe(false);
    expect(field().value).toBe("spoken text");
  });

  it("keeps what was typed after a failed dictation when Retry is pressed elsewhere", async () => {
    let failed = false;
    transcribe = async () => {
      if (failed) return "spoken text";
      failed = true;
      throw new VoiceTranscriptionError({ code: "transcription-failed", message: "No." });
    };
    await draw();
    await press("Mic");
    await act(async () => mocks.session.controller.stop());
    await settle();
    await typeInTryIt("typed since");

    await draw({ active: false });
    await act(async () => mocks.session.retry());
    await settle();
    expect(field().value).toContain("typed since");
    expect(field().value).toContain("spoken text");
  });

  it("keeps the mic off while another box holds a failed recording", async () => {
    transcribe = async () => {
      throw new VoiceTranscriptionError({ code: "transcription-failed", message: "Refused." });
    };
    await draw();
    await act(async () => {
      await mocks.session.start(
        createVoiceInputTarget("chat", () => "", vi.fn(), { start: 0, end: 0 }),
      );
      await mocks.session.controller.stop();
    });
    await settle();
    expect(button("Mic").disabled).toBe(true);
    expect(element.textContent).toContain("waiting in another box");
    expect(mocks.session.controller.holdsRecording).toBe(true);

    await act(async () => mocks.session.cancel("chat"));
    await settle();
    expect(button("Mic").disabled).toBe(false);
    expect(element.textContent).not.toContain("waiting in another box");
  });

  it("draws and reads nothing before the tab is first shown", async () => {
    const getState = vi.fn(mocks.dictation.getState);
    mocks.dictation = { ...mocks.dictation, getState };
    await draw({ active: false, headerOnly: true });
    expect(element.textContent).toBe("");
    expect(getState).not.toHaveBeenCalled();
    expect(mocks.readPermission).not.toHaveBeenCalled();
  });

  it("forgets a typed key and moves the key card once the tab has been left", async () => {
    mocks.dictation = createFakeMeshRouterDictation();
    const sections = () =>
      [...element.querySelectorAll("section")].map((entry) => entry.getAttribute("aria-label"));
    await draw();
    await type("Groq key", "gsk_fake_test_value");
    expect(sections().indexOf("Key")).toBeLessThan(sections().indexOf("Try it"));

    await draw({ active: false });
    await draw();
    expect(element.querySelector<HTMLInputElement>('input[aria-label="Groq key"]')!.value).toBe("");

    await act(async () => void mocks.dictation.saveKey("gsk_fake_test_value"));
    await settle();
    await draw({ active: false });
    await draw();
    expect(sections().indexOf("Key")).toBeGreaterThan(sections().indexOf("Try it"));
  });

  it("says when a change could not be saved", async () => {
    mocks.dictation = {
      ...mocks.dictation,
      saveSettings: async () => {
        throw new Error("no");
      },
    };
    await draw();
    await press("Clean");
    expect(mocks.alert).toHaveBeenCalledWith("That didn’t work. Try again.");
  });

  it("asks before turning history off, even with nothing listed", async () => {
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      {
        key: "saved",
        settings: { tone: "formal", ownInstructions: "", words: [], keepsHistory: true },
      },
    );
    await draw();
    await press("Save history");
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  it("copies the original words only of a text that has others", async () => {
    mocks.dictation = createFakeMeshRouterDictation(
      {
        getHistory: async () => [
          { id: "1", text: "Send it.", heard: "send it", at: 2 },
          { id: "2", text: "Same.", at: 1 },
        ],
      },
      {
        key: "saved",
        settings: { tone: "formal", ownInstructions: "", words: [], keepsHistory: true },
      },
    );
    await draw();
    const titles = [...element.querySelectorAll("button")].map((entry) => entry.textContent);
    expect(titles.filter((title) => title === "Copy")).toHaveLength(2);
    expect(titles.filter((title) => title === "Copy original words")).toHaveLength(1);
    await press("Copy original words");
    await press("Copy");
    expect(mocks.copy.mock.calls).toEqual([["send it"], ["Send it."]]);
  });

  it("says who writes the app's mic down while nothing is chosen", async () => {
    mocks.dictation = createFakeMeshRouterDictation({}, { key: "none" });
    await draw();
    const footer = element.querySelector('section[aria-label="Key"] footer')!.textContent;
    expect(footer).toContain("your website’s voice typing");
    expect(footer).toContain("Apple’s built-in dictation");
    expect(footer).toContain("tones and Dictate in the keyboard stay off");
    expect(footer).toContain("With your key, your recording");
  });

  it("says where the keyboard's mic is and what the keyboard keeps of what you type", async () => {
    await draw();
    const text = () => element.textContent ?? "";
    expect(text()).toContain("pick MeshRouter and tap the microphone.");
    await press("Details");
    expect(text()).toContain(
      "What you type stays on this iPhone. The keyboard remembers only words you keep when it wants to correct them, and your recent emoji. You can clear both in its settings.",
    );
    expect(text()).not.toContain("It does not record your keys.");
  });

  it("says what Remove key does to the Watch's copy before it asks", async () => {
    await draw();
    await press("Remove key");
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringContaining("Your Watch removes its copy") }),
    );
  });

  it("asks before Start from Clean replaces your own instructions", async () => {
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      {
        key: "saved",
        settings: { tone: "own", ownInstructions: "Mine.", words: [], keepsHistory: false },
      },
    );
    await draw();
    await press("Start from Clean");
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  const phone = { state: "missing", bytes: 0, totalBytes: 632_160_123, supported: true } as const;
  const settings = { tone: "formal", ownInstructions: "", words: [], keepsHistory: false } as const;
  const text = () => element.textContent ?? "";

  it("hides speech on the iPhone where the app has no model", async () => {
    await draw();
    expect(button("On this iPhone")).toBeUndefined();
  });

  it("offers the download first, and Groq stays chosen", async () => {
    const saveSettings = vi.fn(async () => {});
    const downloadPhoneModel = vi.fn();
    mocks.dictation = createFakeMeshRouterDictation(
      { saveSettings, downloadPhoneModel },
      { key: "saved", phone },
    );
    await draw();
    expect(button("Download (632 MB)")).toBeUndefined();
    await press("On this iPhone");
    expect(saveSettings).not.toHaveBeenCalled();
    await press("Download (632 MB)");
    expect(downloadPhoneModel).toHaveBeenCalledTimes(1);
  });

  it("shows how far a download is, and goes on from there", async () => {
    const stopPhoneModel = vi.fn();
    mocks.dictation = createFakeMeshRouterDictation(
      { stopPhoneModel },
      { key: "saved", phone: { ...phone, state: "downloading", bytes: 210_400_000 } },
    );
    await draw();
    expect(text()).toContain("Downloading… 210 of 632 MB");
    await press("Stop");
    expect(stopPhoneModel).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    appAtomRegistry.reset();
    root = createRoot(element);
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      { key: "saved", phone: { ...phone, bytes: 210_400_000 } },
    );
    await draw();
    expect(text()).toContain("Download stopped at 210 of 632 MB.");
    expect(button("Continue")).toBeDefined();
  });

  it("switches at once when the model is there, and asks before deleting it", async () => {
    const saveSettings = vi.fn(async () => {});
    const deletePhoneModel = vi.fn(async () => {});
    mocks.dictation = createFakeMeshRouterDictation(
      { saveSettings, deletePhoneModel },
      { key: "none", settings, phone: { ...phone, state: "ready" } },
    );
    await draw();
    await press("On this iPhone");
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ speech: "phone" }));
    await press("Delete model");
    expect(deletePhoneModel).not.toHaveBeenCalled();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(deletePhoneModel).toHaveBeenCalledTimes(1);
  });

  it.each([
    { key: "saved", tone: true },
    // It may be readable again at the next dictation, and then the words go to Groq.
    { key: "unreadable", tone: true },
    { key: "none", tone: false },
  ] as const)("says what leaves the iPhone with the key $key", async ({ key, tone }) => {
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      { key, settings: { ...settings, speech: "phone" }, phone: { ...phone, state: "ready" } },
    );
    await draw();
    const footer = element.querySelector('section[aria-label="Speech to text"] footer')!;
    expect(footer.textContent!.includes("For a tone, the words go to Groq.")).toBe(tone);
    expect(footer.textContent!.includes("Nothing leaves this iPhone.")).toBe(!tone);
    expect(footer.textContent!.includes("Your Watch always uses Groq.")).toBe(tone);
  });

  it.each([
    { key: "saved", keyboardFits: undefined, says: "keyboard once to see if it has enough memory" },
    { key: "none", keyboardFits: undefined, says: "keyboard once to see if it has enough memory" },
    { key: "saved", keyboardFits: false, says: "gives keyboards too little memory" },
    { key: "none", keyboardFits: true, says: "The model is ready." },
  ] as const)(
    "says the model is ready while Groq is chosen: key $key, fits $keyboardFits",
    async ({ key, keyboardFits, says }) => {
      const ready = "The model is ready. To use it, choose On this iPhone above.";
      const model = { ...phone, state: "ready", keyboardFits } as const;
      mocks.dictation = createFakeMeshRouterDictation({}, { key, settings, phone: model });
      await draw();
      const footer = () =>
        element.querySelector('section[aria-label="Speech to text"] footer')!.textContent;
      expect(footer()).toContain(ready);
      expect(footer()).toContain(says);
      expect(footer()).toContain("Check numbers and names");
      await act(async () => void mocks.dictation.saveSettings({ ...settings, speech: "phone" }));
      await settle();
      expect(footer()).not.toContain(ready);
      expect(footer()).toContain("Check numbers and names");
    },
  );

  it("says when the model doesn't know the chosen language", async () => {
    const notKnown = "doesn’t know this language";
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      {
        key: "saved",
        settings: { ...settings, language: "ja" },
        phone: { ...phone, state: "ready" },
      },
    );
    await draw();
    expect(text()).toContain(notKnown);
    await act(async () => void mocks.dictation.saveSettings({ ...settings, language: "de" }));
    await settle();
    expect(text()).not.toContain(notKnown);
  });

  const footer = (section: string) =>
    element.querySelector(`section[aria-label="${section}"] footer`)!.textContent;
  const onPhone = { ...settings, speech: "phone" } as const;
  const ready = { ...phone, state: "ready" } as const;
  const EVERY_TONE = ["Formal", "Clean", "Casual", "Short", "Exact words", "My own instructions"];
  const offTones = () => EVERY_TONE.filter((label) => button(label).disabled);
  const needsMore = ["Casual", "Short", "My own instructions"];
  const NEEDS_MORE =
    "Casual and Short need a Groq key, or iOS 27.2 with Apple Intelligence. My own instructions need a Groq key. Until then they write like Clean.";
  const ON_DEVICE =
    "Done on this iPhone, for the keyboard and this app. Long texts write like Clean. My own instructions need a Groq key.";

  it.each([
    {
      name: "a key",
      initial: { key: "saved", settings: onPhone, tones: ["formal", "clean", "exact"] },
      off: [],
      says: "Used by the keyboard, this app and the Watch.",
    },
    {
      name: "no key and Apple's model",
      initial: {
        key: "none",
        settings: onPhone,
        tones: ["formal", "clean", "casual", "short", "exact"],
      },
      off: ["My own instructions"],
      says: ON_DEVICE,
    },
    {
      name: "a key that can't be read",
      initial: {
        key: "unreadable",
        settings: onPhone,
        tones: ["formal", "clean", "casual", "short", "exact", "own"],
      },
      off: [],
      says: "Used by the keyboard, this app and the Watch.",
    },
    {
      name: "no key and tones left out",
      initial: { key: "none", settings: onPhone },
      off: needsMore,
      says: NEEDS_MORE,
    },
    {
      name: "no key and no model of Apple's",
      initial: { key: "none", settings: onPhone, tones: ["formal", "clean", "exact"] },
      off: needsMore,
      says: NEEDS_MORE,
    },
    {
      name: "no key and Groq chosen",
      initial: { key: "none", settings },
      off: EVERY_TONE,
      says: "Needs your Groq key.",
    },
  ] as const)("offers the tones that work with $name", async ({ initial, off, says }) => {
    mocks.dictation = createFakeMeshRouterDictation({}, { phone: ready, ...initial });
    await draw();
    expect(offTones()).toEqual(off);
    expect(footer("Tone")).toBe(says);
    // The chosen one keeps its mark, also when it is off.
    expect(button("Formal").getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the box for own instructions only with a key", async () => {
    const own = { ...onPhone, tone: "own" } as const;
    const box = () => element.querySelector('input[aria-label="My own instructions"]');
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      {
        key: "none",
        settings: own,
        phone: ready,
        tones: ["formal", "clean", "casual", "short", "exact"],
      },
    );
    await draw();
    expect(box()).toBeNull();
    expect(button("My own instructions").getAttribute("aria-pressed")).toBe("true");

    await act(async () => root.unmount());
    appAtomRegistry.reset();
    root = createRoot(element);
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      { key: "saved", settings: own, phone: ready },
    );
    await draw();
    expect(box()).not.toBeNull();
    expect(button("Start from Clean")).toBeDefined();
  });

  it("shows what the model takes, once that is known", async () => {
    mocks.dictation = createFakeMeshRouterDictation({}, { key: "none", settings, phone: ready });
    await draw();
    expect(text()).not.toContain("Storage used");

    await act(async () => root.unmount());
    appAtomRegistry.reset();
    root = createRoot(element);
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      { key: "none", settings, phone: { ...ready, usedBytes: 904_300_000 } },
    );
    await draw();
    expect(text()).toContain("Storage used 904 MB The model and the copies iOS makes of it.");
    expect(button("Delete model")).toBeDefined();
  });

  it.each([
    { state: "failed", says: "The download didn’t work. Try again." },
    { state: "noSpace", says: "Not enough space. Free up 2 GB, then try again." },
  ] as const)("deletes what is left after $state", async ({ state, says }) => {
    const deletePhoneModel = vi.fn(async () => {});
    mocks.dictation = createFakeMeshRouterDictation(
      { deletePhoneModel },
      { key: "saved", phone: { ...phone, state, bytes: 210_400_000, usedBytes: 210_400_000 } },
    );
    await draw();
    expect(text()).toContain(says);
    expect(text()).not.toContain("Download stopped");
    expect(text()).not.toContain("Storage used");
    expect(button("Continue")).toBeDefined();
    await press("Delete model");
    expect(deletePhoneModel).not.toHaveBeenCalled();
    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(deletePhoneModel).toHaveBeenCalledTimes(1);
  });

  it.each([
    { state: "failed", bytes: 0 },
    { state: "downloading", bytes: 210_400_000 },
    { state: "waiting", bytes: 210_400_000 },
  ] as const)("has nothing to delete when $state with $bytes bytes", async ({ state, bytes }) => {
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      { key: "saved", phone: { ...phone, state, bytes } },
    );
    await draw();
    expect(button("Delete model")).toBeUndefined();
  });

  it("says that the iPhone cleans up by itself", async () => {
    mocks.dictation = createFakeMeshRouterDictation(
      {},
      { key: "none", settings: onPhone, phone: ready },
    );
    await draw();
    expect(footer("Speech to text")).toContain(
      "Nothing leaves this iPhone. It also takes words back, writes the lists and marks you say, and removes “um”.",
    );
    expect(footer("Key")).toBe(
      "You need no key for this. With one, Groq writes the tones, and your Watch can use it.",
    );
    await press("Exact words");
    await settle();
    expect(footer("Speech to text")).toContain(
      "Nothing leaves this iPhone. You get the words as you said them.",
    );
    expect(footer("Speech to text")).not.toContain("takes words back");

    await act(async () => void mocks.dictation.saveKey("gsk_fake_test_value"));
    await settle();
    expect(footer("Speech to text")).toContain(
      "Without internet, the iPhone cleans up the words itself, without the tone.",
    );
    await press("Remove key");
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message:
          "The iPhone then cleans up by itself, and any kept recording is deleted. Your Watch removes its copy the next time you open MeshRouter there near your iPhone.",
      }),
    );
  });
});
