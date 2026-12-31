import { useAtomValue } from "@effect/atom-react";
import { resolveMarkedText } from "@meshrouter/client-runtime/errors";
import * as Clipboard from "expo-clipboard";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Linking, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { AppText as Text, AppTextInput, PLAIN_INPUT_CLASS_NAME } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { subscribeAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { LARGE_TEXT_SCALE, MAX_TEXT_SCALE } from "../../lib/typography";
import { meshrouterDictation } from "../../native/meshrouterDictation";
import { GROQ_KEYS_URL } from "../../native/meshrouterDictationNames";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import {
  LONGEST_OWN_INSTRUCTIONS,
  type DictationOutcome,
  type DictationSettings,
  type DictationState,
  type PhoneModel,
  type SavedDictation,
  type Tone,
} from "../../native/meshrouterDictation.types";
import { appAtomRegistry } from "../../state/atom-registry";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSelectRow } from "../settings/components/SettingsSelectRow";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import {
  ComposerDictationButton,
  ComposerDictationError,
  CompactVoiceWaveform,
} from "../voice-input/ComposerDictationControl";
import {
  dictationProblemMessage,
  micWriterMessage,
  plainWordsMessage,
} from "../voice-input/dictationMessages";
import { dictationStateAtom, lastDictationAtom } from "../voice-input/dictationState";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { voiceInputAtom } from "../voice-input/VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import {
  CLEAN_TONE_STARTER,
  TONE_OPTIONS,
  dictationChecklist,
  dictationLanguageLabel,
  dictationLanguages,
  isLanguageOnPhone,
  formatDictationDuration,
  formatWordsText,
  megabytes,
  parseWordsText,
  clampOwnInstructions,
  saveDictationKey,
  saveDictationSettings,
  setDictationHistoryEnabled,
  signingExpiry,
  tryItOutcome,
  type KeyCheckOutcome,
} from "./dictationModel";

const GROQ_DATA_CONTROLS_URL = "https://console.groq.com/docs/your-data";
const TRY_IT_OWNER_KEY = "dictation-try-it";
const HISTORY_SHOWN_FIRST = 10;
const OWN_COUNT_SHOWN_FROM = 800;
const UNFOLD = FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System);

type MicrophonePermission = "granted" | "ask" | "denied";

function toMicrophonePermission(response: {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}): MicrophonePermission {
  return response.granted ? "granted" : response.canAskAgain ? "ask" : "denied";
}

function readMicrophonePermission() {
  return getRecordingPermissionsAsync().then(
    toMicrophonePermission,
    (): MicrophonePermission => "ask",
  );
}

function ChecklistStep(props: {
  readonly done: boolean;
  readonly title: string;
  /** Paragraphs, shown while the step is open. */
  readonly details: readonly string[];
}) {
  const m = useMessages();
  const details = props.done ? [] : props.details;
  // The circle's box follows the title's line, so it stays level with it at large text.
  const markHeight = Math.max(24, 22 * Math.min(useWindowDimensions().fontScale, MAX_TEXT_SCALE));
  return (
    <View
      accessible
      accessibilityLabel={[
        props.title,
        props.done
          ? m(msg({ context: "setup step state" })`done`)
          : m(msg({ context: "setup step state" })`not done`),
        ...details,
      ].join(", ")}
      className={cn(
        "min-h-14 flex-row gap-3 px-4 py-3",
        details.length > 0 ? "min-h-18 items-start" : "items-center",
      )}
    >
      <View className="w-6 items-center justify-center" style={{ height: markHeight }}>
        <SymbolView
          name={props.done ? "checkmark.circle.fill" : "circle"}
          size={20}
          tintColorClassName={props.done ? "accent-status-online" : "accent-icon-muted"}
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="rowTitle" className="text-foreground">
          {props.title}
        </Text>
        {details.map((paragraph, index) => (
          <Text
            key={paragraph}
            textRole="rowDetail"
            className={cn("text-foreground-muted", index > 0 && "mt-1.5")}
          >
            {paragraph}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** A row that opens a web page: the text's own colour, underlined. */
function LinkRow(props: { readonly label: string; readonly url: string }) {
  return (
    <RowPressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL(props.url)}
      className="min-h-[48px] justify-center bg-grouped-card px-4 py-3 android:min-h-14"
    >
      <Text textRole="rowTitle" className="text-foreground underline">
        {props.label}
      </Text>
    </RowPressable>
  );
}

function TryItSection() {
  const gt = useGT();
  const m = useMessages();
  const stacked = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  const active = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const selectTab = useSelectWorkspaceTab();
  const [tryText, setTryText] = useState("");
  const [trySelection, setTrySelection] = useState<ComposerEditorSelection>({ start: 0, end: 0 });
  // Retry from the pill reads the box as it is then, not as it was when the recording started.
  const latestText = useRef(tryText);
  const latestSelection = useRef(trySelection);
  const changeText = (value: string) => {
    latestText.current = value;
    setTryText(value);
  };
  const changeSelection = (selection: ComposerEditorSelection) => {
    latestSelection.current = selection;
    setTrySelection(selection);
  };
  const [copied, setCopied] = useState(false);
  const [heard, setHeard] = useState<DictationOutcome | null>(null);

  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- follows results published by the voice session, keeping only those started here
  useEffect(
    () =>
      appAtomRegistry.subscribe(lastDictationAtom, (finished) => {
        const { session } = appAtomRegistry.get(voiceInputAtom);
        const startedHere = session.getSnapshot().ownerKey === TRY_IT_OWNER_KEY;
        setHeard((shown) => tryItOutcome(shown, finished, startedHere));
      }),
    [],
  );

  // Recording here would delete the recording another box kept for Retry.
  const { session } = useAtomValue(voiceInputAtom);
  const keptElsewhere = useSyncExternalStore(
    session.subscribe,
    () => session.controller.holdsRecording && session.ownerKey !== TRY_IT_OWNER_KEY,
  );

  const voice = useVoiceInputController({
    ownerKey: TRY_IT_OWNER_KEY,
    label: gt`Try it`,
    draftText: tryText,
    readDraftMessage: () => latestText.current,
    selection: trySelection,
    readSelection: () => latestSelection.current,
    onChangeDraftMessage: (value, selection) => {
      changeText(value);
      changeSelection(selection);
    },
    onChangeSelection: changeSelection,
    disabled: keptElsewhere,
    hidden: !active,
    onOpen: () => selectTab("dictation"),
  });
  const voicePresentation = resolveVoiceComposerPresentation(voice.state, m, false);

  return (
    <SettingsSection separated title={gt`Try it`}>
      <View>
        <View className="px-4 py-3">
          <AppTextInput
            accessibilityLabel={gt`Try it`}
            placeholder={gt`Tap the mic and talk, or try the keyboard here.`}
            value={tryText}
            onChangeText={changeText}
            onSelectionChange={(event) => changeSelection(event.nativeEvent.selection)}
            readOnly={voice.freezesEditor}
            multiline
            textAlignVertical="top"
            className={cn(PLAIN_INPUT_CLASS_NAME, "min-h-24")}
          />
        </View>
        <View
          className={cn(
            "min-h-14 pl-4 pr-2",
            stacked ? "gap-1 py-1" : "flex-row items-center gap-1",
          )}
        >
          <View className={cn("min-w-0", !stacked && "flex-1")}>
            {voice.state.phase === "recording" ? (
              <CompactVoiceWaveform audioLevels={voice.audioLevels} />
            ) : keptElsewhere ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`A recording is waiting in another box. Send or discard it first.`}
              </Text>
            ) : voicePresentation.statusLabel && voice.state.phase !== "error" ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {voicePresentation.statusLabel}
              </Text>
            ) : null}
          </View>
          <View className="flex-row items-center justify-end gap-1">
            {tryText ? (
              <IconButton
                icon={copied ? "checkmark" : "doc.on.doc"}
                accessibilityLabel={copied ? gt`Copied` : gt`Copy`}
                onPress={() => {
                  void Clipboard.setStringAsync(tryText).then(
                    () => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2_000);
                    },
                    () => {},
                  );
                }}
              />
            ) : null}
            <ComposerDictationButton
              state={voice.state}
              statusLabel={voicePresentation.statusLabel}
              isAvailable={voice.isAvailable}
              disabled={keptElsewhere}
              onStart={voice.start}
              onStop={voice.stop}
              onCancel={voice.cancel}
            />
          </View>
        </View>
      </View>
      {voice.state.phase === "error" ? (
        <ComposerDictationError
          error={voice.state.error}
          code={voice.state.errorCode}
          onDismiss={voice.cancel}
        />
      ) : null}
      {heard?.ok ? (
        <ListRowLayout
          label={gt`What was heard`}
          description={heard.heard}
          detail={formatDictationDuration(heard.totalMs)}
          meta={
            heard.plainBecause ? (
              <Text textRole="footnote" className="text-warning-foreground">
                {resolveMarkedText(plainWordsMessage(heard.plainBecause).i18nMessage, m)}
              </Text>
            ) : null
          }
        />
      ) : null}
    </SettingsSection>
  );
}

const MODEL_KEEP_AWAKE = "dictation-model";
/** What the iPhone writes without a key or a text model. */
const RULE_TONES: readonly Tone[] = ["formal", "clean", "exact"];

/** Groq, or the model on this iPhone with its download. */
function SpeechSection(props: {
  readonly phone: PhoneModel;
  readonly onPhone: boolean;
  /** Also true for a key that can't be read now: the next dictation may use it. */
  readonly hasKey: boolean;
  /** Word for word, without any clean-up. */
  readonly exact: boolean;
  /** Said when the model doesn't know the chosen language. */
  readonly languageProblem: string | undefined;
  readonly onChoose: (speech: "groq" | "phone") => void;
  readonly onFailed: () => void;
}) {
  const gt = useGT();
  const { phone, onPhone, hasKey } = props;
  const [asked, setAsked] = useState(false);
  const busy = phone.state === "downloading" || phone.state === "waiting";
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- a locked screen would stop the download
  useEffect(() => {
    if (!busy) return;
    const awake = activateKeepAwakeAsync(MODEL_KEEP_AWAKE).catch(() => {});
    return () => void awake.then(() => deactivateKeepAwake(MODEL_KEEP_AWAKE)).catch(() => {});
  }, [busy]);

  const ready = phone.state === "ready";
  const total = megabytes(phone.totalBytes);
  const done = megabytes(phone.bytes);
  // Bytes are here and nothing brings more: after Stop, a failure or a full iPhone.
  const started = !ready && !busy && phone.bytes > 0;
  const downloads =
    phone.supported && !ready && (asked || onPhone || phone.state !== "missing" || started);
  const shown = onPhone || downloads;
  const problem =
    phone.state === "noSpace"
      ? gt`Not enough space. Free up 2 GB, then try again.`
      : phone.state === "failed"
        ? gt`The download didn’t work. Try again.`
        : undefined;
  const footer = [
    ready && props.languageProblem,
    // It starts by itself only when the keyboard is known to have the memory.
    ready &&
      !onPhone &&
      !props.languageProblem &&
      gt`The model is ready. To use it, choose On this iPhone above.`,
    onPhone &&
      (hasKey
        ? gt`Your recording stays on this iPhone. For a tone, the words go to ${{ provider: "Groq" }}. Choose Exact words and nothing leaves the iPhone. Without internet, the iPhone cleans up the words itself, without the tone.`
        : props.exact
          ? gt`Nothing leaves this iPhone. You get the words as you said them.`
          : gt`Nothing leaves this iPhone. It also takes words back, writes the lists and marks you say, and removes “um”.`),
    downloads &&
      gt`Wi-Fi only. Needs 2 GB free. Keep ${{ product: "MeshRouter" }} open until it’s done.`,
    (shown || ready) && gt`Check numbers and names: the model sometimes gets them wrong.`,
    (shown || (ready && phone.keyboardFits !== true)) &&
      (phone.keyboardFits === undefined
        ? gt`Open the ${{ product: "MeshRouter" }} keyboard once to see if it has enough memory.`
        : phone.keyboardFits
          ? gt`The first time, the keyboard needs up to a minute to get ready. This can happen again after an iOS update.`
          : gt`This iPhone gives keyboards too little memory for the model. It works in the ${{ product: "MeshRouter" }} app. In the keyboard, tap Insert last, or choose ${{ provider: "Groq" }}.`),
    onPhone && hasKey && gt`Your Watch always uses ${{ provider: "Groq" }}.`,
    shown &&
      gt`Speech model: ${{ model: "Parakeet Ultra" }} by ${{ maker: "Moondream" }}, based on ${{ base: "NVIDIA Parakeet" }}. ${{ license: "CC BY 4.0" }}.`,
  ]
    .filter((text) => typeof text === "string")
    .join("\n\n");

  const confirmDelete = () => {
    void Dialog.confirm({
      title: gt`Delete the model?`,
      message: hasKey
        ? gt`Dictation goes back to ${{ provider: "Groq" }}. You can download it again.`
        : gt`Dictate in the keyboard then needs a ${{ provider: "Groq" }} key. You can download the model again.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => {
        setAsked(false);
        void meshrouterDictation.deletePhoneModel().catch(props.onFailed);
      },
    });
  };

  return (
    <SettingsSection
      separated
      title={gt`Speech to text`}
      problem={problem}
      footer={footer || undefined}
    >
      <ListChoiceRow
        // oxlint-disable-next-line meshrouter/no-untranslated-copy -- a product name
        label="Groq"
        description={gt`Fast. Needs internet and your ${{ provider: "Groq" }} key.`}
        selected={!onPhone}
        onPress={() => props.onChoose("groq")}
      />
      <ListChoiceRow
        label={gt`On this iPhone`}
        description={
          !phone.supported
            ? gt`This iPhone doesn’t have enough memory for this. ${{ provider: "Groq" }} works.`
            : ready
              ? gt`Works without internet or a key. Your recording stays on this iPhone.`
              : gt`Works without internet or a key. Your recording stays on this iPhone. Needs a ${{ size: total }} MB download.`
        }
        selected={onPhone}
        disabled={!phone.supported}
        onPress={() => (ready ? props.onChoose("phone") : setAsked(true))}
      />
      {downloads && busy ? (
        <ListRowLayout
          label={
            phone.state === "waiting"
              ? gt`Waiting for Wi-Fi.`
              : gt`Downloading… ${{ done }} of ${{ total }} MB`
          }
        />
      ) : null}
      {downloads && busy ? (
        <ListActionRow label={gt`Stop`} onPress={() => meshrouterDictation.stopPhoneModel()} />
      ) : null}
      {downloads && started && phone.state === "missing" ? (
        <ListRowLayout label={gt`Download stopped at ${{ done }} of ${{ total }} MB.`} />
      ) : null}
      {downloads && !busy ? (
        <ListActionRow
          icon="arrow.down.circle"
          label={started ? gt`Continue` : gt`Download (${{ size: total }} MB)`}
          onPress={() => meshrouterDictation.downloadPhoneModel()}
        />
      ) : null}
      {ready && phone.usedBytes !== undefined ? (
        <ListRowLayout
          label={gt`Storage used`}
          description={gt`The model and the copies iOS makes of it.`}
          detail={gt`${{ size: megabytes(phone.usedBytes) }} MB`}
        />
      ) : null}
      {ready || (downloads && started) ? (
        <ListActionRow
          icon="trash"
          label={gt`Delete model`}
          tone="danger"
          onPress={confirmDelete}
        />
      ) : null}
    </SettingsSection>
  );
}

export function DictationScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
}) {
  const gt = useGT();
  // A tab not shown yet draws only its header, and reads nothing.
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  return (
    <SettingsScreen
      title={gt`Dictation`}
      workspaceRoot={props.workspace}
      trailing={props.headerTrailing}
    >
      {headerOnly ? null : <DictationContent />}
    </SettingsScreen>
  );
}

function DictationContent() {
  const state = useAtomValue(dictationStateAtom);
  const [microphone, setMicrophone] = useState<MicrophonePermission | null>(null);

  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- reads microphone permission and re-checks when returning from Settings
  useEffect(() => {
    let active = true;
    const read = () => {
      void readMicrophonePermission().then((next) => {
        if (active) setMicrophone(next);
      });
    };
    read();
    const unsubscribe = subscribeAppActive(read);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Empty until both are read, so "no key" never flashes.
  return state === null || microphone === null ? null : (
    <DictationPage state={state} microphone={microphone} onMicrophone={setMicrophone} />
  );
}

function DictationPage({
  state,
  microphone,
  onMicrophone,
}: {
  readonly state: DictationState;
  readonly microphone: MicrophonePermission;
  readonly onMicrophone: (next: MicrophonePermission) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const say = (text: ReturnType<typeof dictationProblemMessage>) =>
    resolveMarkedText(text.i18nMessage, m);
  const showFailed = () => Dialog.alert(say(dictationProblemMessage("failed")));
  const locale = useFormattingLocale();
  const insets = useSafeAreaInsets();
  const active = use(NativeWorkspaceTabActivityContext)?.active ?? true;

  const [now, setNow] = useState(() => Date.now());
  // Decided at each visit, so the key card stays put while its answer is read.
  const [keyFirst, setKeyFirst] = useState(() => state.key === "none");
  const [history, setHistory] = useState<readonly SavedDictation[]>([]);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [checklistExpanded, setChecklistExpanded] = useState(false);
  const [privacyExpanded, setPrivacyExpanded] = useState(false);
  const [replacingKey, setReplacingKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [keyResult, setKeyResult] = useState<KeyCheckOutcome | null>(null);
  const [keyFailed, setKeyFailed] = useState(false);
  const [ownDraft, setOwnDraft] = useState<string | null>(null);
  const [wordsDraft, setWordsDraft] = useState<string | null>(null);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- history lives in the native module and may have changed with the state
  useEffect(() => {
    if (!state.settings.keepsHistory) return;
    let active = true;
    void meshrouterDictation.getHistory().then((items) => {
      if (active) setHistory(items);
    });
    return () => {
      active = false;
    };
  }, [state]);

  const { settings } = state;
  const hasKey = state.key === "saved";
  const onPhone = settings.speech === "phone";
  const canChooseLanguage = hasKey || onPhone;
  // Without a key the iPhone does the tones itself, and only some may work.
  const toneWorks = (tone: Tone) =>
    hasKey || (onPhone && (state.tones ?? RULE_TONES).includes(tone));
  const keyUnreadable = state.key === "unreadable";
  const checklist = dictationChecklist({ state, microphoneGranted: microphone === "granted" });
  const expiry = signingExpiry(state.worksUntil, now);
  const expiryDate = expiry
    ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(
        new Date(expiry.worksUntil),
      )
    : null;
  const needsKey = gt`Needs your ${{ provider: "Groq" }} key.`;
  const ownText = ownDraft ?? settings.ownInstructions;
  const wordsText = wordsDraft ?? formatWordsText(settings.words);
  const wordsUnsaved =
    wordsDraft !== null &&
    formatWordsText(parseWordsText(wordsDraft)) !== formatWordsText(settings.words);
  const privacy = gt`With your key, your recording, its words and your tone, language and word settings go straight to ${{ provider: "Groq" }}. ${{ provider: "Groq" }} may keep some for up to 30 days to fix faults or check abuse.`;
  // A key that can't be read now still brings all the tones.
  const toneFooter = toneWorks("own")
    ? gt`Used by the keyboard, this app and the Watch.`
    : !onPhone
      ? needsKey
      : toneWorks("casual") || toneWorks("short")
        ? gt`Done on this iPhone, for the keyboard and this app. Long texts write like Clean. My own instructions need a ${{ provider: "Groq" }} key.`
        : gt`Casual and Short need a ${{ provider: "Groq" }} key, or iOS 27.2 with Apple Intelligence. My own instructions need a ${{ provider: "Groq" }} key. Until then they write like Clean.`;
  const keyProblem = keyFailed
    ? say(dictationProblemMessage("failed"))
    : keyResult && !keyResult.saved
      ? m(keyResult.message)
      : keyUnreadable
        ? say(dictationProblemMessage("keyUnreadable"))
        : undefined;
  const keyStatus = keyResult?.saved ? m(keyResult.message) : undefined;
  const showKeyInput = state.key === "none" || (hasKey && replacingKey);
  const keyFooter =
    keyProblem || keyStatus
      ? undefined
      : hasKey
        ? onPhone
          ? gt`Only for tones and your Watch. Your Watch gets this key by itself.`
          : [
              gt`${{ provider: "Groq" }}’s free plan allows 10 requests a minute and 100 a day, and 30 minutes of sound an hour and 2 hours a day, for your whole ${{ provider: "Groq" }} account.`,
              privacy,
              gt`Your Watch gets this key by itself.`,
            ].join("\n\n")
        : onPhone
          ? gt`You need no key for this. With one, ${{ provider: "Groq" }} writes the tones, and your Watch can use it.`
          : [
              m(micWriterMessage(state)),
              gt`Until there is a key, tones and Dictate in the keyboard stay off.`,
              privacy,
            ].join("\n\n");

  const applySettings = (patch: Partial<DictationSettings>) => {
    void saveDictationSettings(meshrouterDictation, settings, patch).catch(showFailed);
  };

  const requestMicrophone = () => {
    void requestRecordingPermissionsAsync()
      .then(toMicrophonePermission, readMicrophonePermission)
      .then(onMicrophone);
  };

  const submitKey = () => {
    const draft = keyDraft;
    if (!draft.trim() || savingKey) return;
    setKeyDraft("");
    setSavingKey(true);
    setKeyResult(null);
    setKeyFailed(false);
    void saveDictationKey(meshrouterDictation, draft)
      .then((outcome) => {
        setKeyResult(outcome);
        if (outcome.saved) setReplacingKey(false);
      })
      .catch(() => setKeyFailed(true))
      .finally(() => setSavingKey(false));
  };

  const resetKeyCard = (replacing: boolean) => {
    setKeyDraft("");
    setKeyResult(null);
    setKeyFailed(false);
    setReplacingKey(replacing);
  };

  // The tab stays mounted: leaving forgets the typed key, coming back reads the day again.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (active) {
      setNow(Date.now);
      setKeyFirst(state.key === "none");
    } else resetKeyCard(false);
  }

  const confirmRemoveKey = () => {
    void Dialog.confirm({
      title: gt`Remove ${{ provider: "Groq" }} key?`,
      message: onPhone
        ? gt`The iPhone then cleans up by itself, and any kept recording is deleted. Your Watch removes its copy the next time you open ${{ product: "MeshRouter" }} there near your iPhone.`
        : gt`Dictation in the keyboard stops, and any kept recording is deleted. The app’s mic then uses your website’s voice typing, or Apple’s built-in dictation if there is none. Your Watch removes its copy the next time you open ${{ product: "MeshRouter" }} there near your iPhone.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () => {
        resetKeyCard(false);
        void meshrouterDictation.removeKey().catch(() => setKeyFailed(true));
      },
    });
  };

  const setHistoryEnabled = (enabled: boolean) => {
    const apply = () => {
      if (!enabled) setHistory([]);
      void setDictationHistoryEnabled(meshrouterDictation, settings, enabled).catch(showFailed);
    };
    // Off also deletes the kept recording and the last text, so it asks with nothing listed too.
    if (!enabled) {
      void Dialog.confirm({
        title: gt`Turn off history?`,
        message: gt`Turning history off also deletes saved texts, the kept recording, and the last text.`,
        confirmText: gt`Turn off`,
        destructive: true,
        onConfirm: apply,
      });
      return;
    }
    apply();
  };

  const confirmClearHistory = () => {
    void Dialog.confirm({
      title: gt`Clear all history?`,
      message: gt`This deletes all saved texts, the kept recording, and the last text.`,
      confirmText: gt`Clear all`,
      destructive: true,
      onConfirm: () => {
        void meshrouterDictation.clearHistory().then(() => setHistory([]), showFailed);
      },
    });
  };

  const startFromClean = () => {
    const apply = () => setOwnDraft(m(CLEAN_TONE_STARTER));
    if (!ownText.trim()) return apply();
    void Dialog.confirm({
      title: gt`Replace your instructions?`,
      message: gt`What you wrote is replaced by the Clean tone’s instructions.`,
      confirmText: gt`Replace`,
      onConfirm: apply,
    });
  };

  const historyTime = (at: number) => {
    const date = new Date(at);
    const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(date);
    if (date.toDateString() === new Date(now).toDateString()) return gt`Today, ${{ time }}`;
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      date,
    );
  };

  /** A setup row, faded in when the person unfolds the finished list. */
  const setupRow = (key: string, row: ReactNode) => (
    <Animated.View key={key} entering={checklist.ready ? UNFOLD : undefined}>
      {row}
    </Animated.View>
  );
  const showSteps = !checklist.ready || checklistExpanded;

  const keySection = (
    <SettingsSection
      separated
      title={gt`Key`}
      status={keyStatus}
      problem={keyProblem}
      footer={keyUnreadable ? undefined : keyFooter}
    >
      {showKeyInput ? (
        <View>
          <ListInputRow
            label={gt`${{ provider: "Groq" }} key`}
            placeholder="gsk_…"
            secret
            value={keyDraft}
            saving={savingKey}
            disabled={savingKey}
            returnKeyType="done"
            onChangeText={setKeyDraft}
            onSubmit={submitKey}
          />
          {keyDraft.trim() && !savingKey ? (
            <View className="px-4 py-3">
              <Button label={gt`Save key`} tone="primary" fullWidth onPress={submitKey} />
            </View>
          ) : null}
        </View>
      ) : (
        <ListRowLayout
          icon="key"
          label={gt`${{ provider: "Groq" }} key`}
          detail={
            hasKey
              ? m(msg({ context: "a key that is stored" })`Saved`)
              : m(msg({ context: "a key that cannot be read now" })`Locked`)
          }
        />
      )}
      {savingKey ? (
        <ListActionRow
          label={gt`Checking with ${{ provider: "Groq" }}…`}
          loading
          onPress={submitKey}
        />
      ) : null}
      {hasKey && !replacingKey && !savingKey ? (
        <ListActionRow label={gt`Replace key`} onPress={() => resetKeyCard(true)} />
      ) : null}
      {hasKey && !replacingKey && !savingKey ? (
        <ListActionRow label={gt`Remove key`} tone="danger" onPress={confirmRemoveKey} />
      ) : null}
      {hasKey && replacingKey && !savingKey ? (
        <ListActionRow label={gt`Keep the old key`} onPress={() => resetKeyCard(false)} />
      ) : null}
      {state.key === "none" ? (
        <LinkRow label={gt`Get a key at ${{ url: "console.groq.com" }}`} url={GROQ_KEYS_URL} />
      ) : null}
      <LinkRow label={gt`${{ provider: "Groq" }}’s data controls`} url={GROQ_DATA_CONTROLS_URL} />
    </SettingsSection>
  );

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-[24px] px-[16px] pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <SettingsSection
        separated
        title={gt`Setup`}
        trailing={
          checklist.ready ? undefined : (
            <Text textRole="footnote" className="px-4 text-foreground-muted">
              {gt`${{ done: checklist.completedCount }} of ${{ total: checklist.totalCount }}`}
            </Text>
          )
        }
        footer={gt`Music pauses while you dictate. Some apps don’t start it again by themselves.`}
      >
        {checklist.ready ? (
          <RowPressable
            accessibilityRole="button"
            accessibilityLabel={gt`Ready`}
            accessibilityState={{ expanded: checklistExpanded }}
            onPress={() => setChecklistExpanded((open) => !open)}
          >
            <ListRowLayout
              label={gt`Ready`}
              leading={
                <SymbolView
                  name="checkmark.circle.fill"
                  size={20}
                  tintColorClassName="accent-status-online"
                  type="monochrome"
                />
              }
              accessory={
                <SymbolView
                  name={checklistExpanded ? "chevron.up" : "chevron.down"}
                  size={12}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                />
              }
            />
          </RowPressable>
        ) : null}
        {showSteps && checklist.needsKey
          ? setupRow(
              "key",
              <ChecklistStep
                done={checklist.keyDone}
                title={gt`${{ provider: "Groq" }} key`}
                details={checklist.keyUnreadable ? [] : [gt`Paste it below.`]}
              />,
            )
          : null}
        {showSteps
          ? setupRow(
              "microphone",
              <ChecklistStep
                done={checklist.microphoneDone}
                title={gt`Microphone`}
                details={[gt`A keyboard can’t ask for the microphone, so the app has to.`]}
              />,
            )
          : null}
        {showSteps && !checklist.microphoneDone
          ? setupRow(
              "allow",
              microphone === "denied" ? (
                <ListActionRow
                  icon="gearshape"
                  label={gt`Open Settings`}
                  onPress={() => void Linking.openSettings()}
                />
              ) : (
                <ListActionRow
                  icon="mic"
                  label={gt`Allow microphone`}
                  onPress={requestMicrophone}
                />
              ),
            )
          : null}
        {showSteps
          ? setupRow(
              "keyboard",
              <ChecklistStep
                done={checklist.keyboardDone}
                title={gt`Keyboard`}
                details={[
                  gt`Open Settings, then Keyboards. Turn on ${{ product: "MeshRouter" }} and Allow Full Access. Then come back, hold the globe in the box below, pick ${{ product: "MeshRouter" }} and tap the microphone.`,
                  onPhone
                    ? gt`iOS will warn you that a keyboard with Full Access can see what you type. ${{ product: "MeshRouter" }} needs it for the microphone, the model and your settings.`
                    : gt`iOS will warn you that a keyboard with Full Access can see what you type. ${{ product: "MeshRouter" }} needs it for the internet and your key.`,
                  ...(privacyExpanded
                    ? [
                        onPhone
                          ? gt`Your recording stays on this iPhone. With a ${{ provider: "Groq" }} key and a tone, the words and your own tone, language and word settings go to ${{ provider: "Groq" }}. Nothing else is sent.`
                          : gt`It sends only your recording, its words and your own tone, language and word settings. Only to ${{ provider: "Groq" }}, and only for a dictation you started.`,
                        gt`What you type stays on this iPhone. The keyboard remembers only words you keep when it wants to correct them, and your recent emoji. You can clear both in its settings.`,
                      ]
                    : []),
                ]}
              />,
            )
          : null}
        {showSteps
          ? setupRow(
              "privacy",
              <RowPressable
                accessibilityLabel={gt`Details`}
                accessibilityRole="button"
                accessibilityState={{ expanded: privacyExpanded }}
                onPress={() => setPrivacyExpanded((open) => !open)}
              >
                <ListRowLayout
                  label={gt`Details`}
                  leading={
                    <SymbolView
                      name="info.circle"
                      size={20}
                      tintColorClassName="accent-icon"
                      type="monochrome"
                    />
                  }
                  accessory={
                    <SymbolView
                      name={privacyExpanded ? "chevron.up" : "chevron.down"}
                      size={12}
                      tintColorClassName="accent-chevron"
                      type="monochrome"
                    />
                  }
                />
              </RowPressable>,
            )
          : null}
        {showSteps && !checklist.keyboardDone
          ? setupRow(
              "settings",
              <ListActionRow
                icon="gearshape"
                label={gt`Open Settings`}
                onPress={() => void Linking.openSettings()}
              />,
            )
          : null}
        {expiry && expiryDate ? (
          <ListRowLayout
            leading={
              expiry.expiresSoon ? (
                <SymbolView
                  name="exclamationmark.triangle"
                  size={20}
                  tintColorClassName="accent-warning-foreground"
                  type="monochrome"
                />
              ) : undefined
            }
            label={
              expiry.expired
                ? gt`Ended on ${{ date: expiryDate }}`
                : gt`Works until ${{ date: expiryDate }}`
            }
            description={
              expiry.expired
                ? gt`Run the install script again.`
                : gt`Run the install script before then.`
            }
          />
        ) : null}
      </SettingsSection>

      {keyFirst && !onPhone ? keySection : null}

      <TryItSection />

      {state.phone ? (
        <SpeechSection
          phone={state.phone}
          onPhone={onPhone}
          hasKey={state.key !== "none"}
          exact={settings.tone === "exact"}
          languageProblem={
            isLanguageOnPhone(settings.language)
              ? undefined
              : say(dictationProblemMessage("languageNotOnPhone"))
          }
          onChoose={(speech) => applySettings({ speech })}
          onFailed={showFailed}
        />
      ) : null}

      <SettingsSection separated title={gt`Tone`} footer={toneFooter}>
        {TONE_OPTIONS.map((option) => (
          <ListChoiceRow
            key={option.value}
            label={m(option.label)}
            description={m(option.description)}
            selected={settings.tone === option.value}
            disabled={!toneWorks(option.value)}
            onPress={() => applySettings({ tone: option.value })}
          />
        ))}
        {settings.tone === "own" && toneWorks("own") ? (
          <View>
            <ListInputRow
              accessibilityLabel={gt`My own instructions`}
              placeholder={gt`For example: friendly, short sentences, British spelling.`}
              value={ownText}
              multiline
              onChangeText={(value) => setOwnDraft(clampOwnInstructions(value))}
            />
            {ownText.length >= OWN_COUNT_SHOWN_FROM ? (
              <Text textRole="footnote" className="px-4 pb-3 text-right text-foreground-muted">
                {gt`${{ count: ownText.length.toLocaleString(locale) }} of ${{ max: LONGEST_OWN_INSTRUCTIONS.toLocaleString(locale) }}`}
              </Text>
            ) : null}
          </View>
        ) : null}
        {settings.tone === "own" && toneWorks("own") ? (
          <View>
            <ListActionRow label={gt`Start from Clean`} onPress={startFromClean} />
            {ownText !== settings.ownInstructions ? (
              <View className="px-4 py-3">
                <Button
                  label={gt`Save`}
                  tone="primary"
                  fullWidth
                  onPress={() => applySettings({ ownInstructions: ownText })}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </SettingsSection>

      <SettingsSection
        separated
        footer={
          onPhone
            ? gt`Knows 25 European languages. For others, choose ${{ provider: "Groq" }}.`
            : hasKey
              ? gt`Choosing one is faster and more accurate.`
              : needsKey
        }
      >
        <View className={cn(!canChooseLanguage && "opacity-45")}>
          <SettingsSelectRow
            label={gt`Language`}
            value={dictationLanguageLabel(settings.language) ?? gt`Automatic`}
            actions={
              canChooseLanguage
                ? [{ code: "", label: gt`Automatic` }, ...dictationLanguages(onPhone)].map(
                    (entry) => ({
                      id: entry.code || "automatic",
                      title: entry.label,
                      state: (settings.language ?? "") === entry.code ? "on" : "off",
                    }),
                  )
                : []
            }
            onSelect={(id) => applySettings({ language: id === "automatic" ? undefined : id })}
          />
        </View>
      </SettingsSection>

      {keyFirst && !onPhone ? null : keySection}

      <SettingsSection
        separated
        title={gt`Words`}
        footer={
          onPhone
            ? gt`One per line. “heard = right” corrects a word. Say only the left side, and the right side is typed exactly. With a ${{ provider: "Groq" }} key and a tone, ${{ provider: "Groq" }} gets the list for clean-up.`
            : gt`One per line. Use “heard = right” for a word it keeps getting wrong. Say only the left side, and the right side is typed exactly.`
        }
      >
        <View>
          <ListInputRow
            accessibilityLabel={gt`Words`}
            // oxlint-disable-next-line meshrouter/no-untranslated-copy -- example word-list entries stay literal
            placeholder={"Kubernetes\ncooper netties = Kubernetes"}
            keyboard="verbatim"
            value={wordsText}
            multiline
            onChangeText={setWordsDraft}
          />
          {wordsUnsaved ? (
            <View className="px-4 py-3">
              <Button
                label={gt`Save`}
                tone="primary"
                fullWidth
                onPress={() => applySettings({ words: parseWordsText(wordsText) })}
              />
            </View>
          ) : null}
        </View>
      </SettingsSection>

      <SettingsSection
        separated
        title={gt`History`}
        footer={
          settings.keepsHistory
            ? undefined
            : gt`Without history, only the last text is kept, for up to an hour, for Insert last.`
        }
      >
        <SettingsSwitchRow
          label={gt`Save history`}
          subtitle={gt`The last 50 texts, only on this iPhone. No sound.`}
          value={settings.keepsHistory}
          onValueChange={setHistoryEnabled}
        />
        {settings.keepsHistory && history.length === 0 ? (
          <ListRowLayout label={gt`Nothing saved yet.`} />
        ) : null}
        {settings.keepsHistory
          ? history.slice(0, showAllHistory ? undefined : HISTORY_SHOWN_FIRST).map((item) => (
              <Menu
                key={item.id}
                actions={[
                  { id: "copy", title: gt`Copy`, image: "doc.on.doc" },
                  ...(item.heard === undefined
                    ? []
                    : [
                        {
                          id: "copyHeard",
                          title: gt`Copy original words`,
                          image: "text.bubble" as const,
                        },
                      ]),
                  {
                    id: "delete",
                    title: gt`Delete`,
                    image: "trash",
                    attributes: { destructive: true },
                  },
                ]}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === "copy" || nativeEvent.event === "copyHeard") {
                    const text = nativeEvent.event === "copy" ? item.text : item.heard;
                    void Clipboard.setStringAsync(text ?? item.text).catch(() => {});
                    return;
                  }
                  void meshrouterDictation.deleteHistory(item.id).then(() => {
                    setHistory((items) => items.filter((entry) => entry.id !== item.id));
                  }, showFailed);
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  className="min-h-18 justify-center gap-1 px-4 py-3 active:opacity-70"
                >
                  <Text textRole="body" className="text-foreground" numberOfLines={3}>
                    {item.text}
                  </Text>
                  <Text textRole="footnote" className="text-foreground-muted">
                    {historyTime(item.at)}
                  </Text>
                </Pressable>
              </Menu>
            ))
          : null}
        {settings.keepsHistory && !showAllHistory && history.length > HISTORY_SHOWN_FIRST ? (
          <ListActionRow
            label={gt`Show all ${{ count: history.length }}`}
            onPress={() => setShowAllHistory(true)}
          />
        ) : null}
        {settings.keepsHistory && history.length > 0 ? (
          <ListActionRow
            icon="trash"
            label={gt`Clear all`}
            tone="danger"
            onPress={confirmClearHistory}
          />
        ) : null}
      </SettingsSection>
    </ScrollView>
  );
}
