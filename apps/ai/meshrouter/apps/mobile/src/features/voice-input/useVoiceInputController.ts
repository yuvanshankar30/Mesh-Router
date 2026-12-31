import { StackActions, useFocusEffect, useRoute } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import { resolveMarkedText } from "@meshrouter/client-runtime/errors";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@meshrouter/client-runtime/voice-input";
import { useGT, useMessages } from "gt-react-native";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import { selectedIssueKeyOf } from "../issues/issueParams";
import { appAtomRegistry } from "../../state/atom-registry";
import { plainWordsMessage } from "./dictationMessages";
import {
  draftChanged,
  forgetPlainWords,
  landPlainWords,
  plainWordsAtom,
  plainWordsFor,
} from "./plainWords";
import { useGlobalVoiceInput, voiceInputAvailableAtom } from "./VoiceInputProvider";
import { prewarmVoiceDestination, voicePrewarmConnectionAtom } from "./voiceDestination";
import { createVoiceInputTarget, type VoiceInputTarget } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  /** The draft as the box shows it now: sending or typing ends the plain-words note. */
  readonly draftText: string;
  readonly readDraftMessage: () => string | null;
  readonly waitForDraft?: VoiceInputTarget["waitForDraft"];
  readonly readResetGeneration?: () => number;
  readonly selection: ComposerEditorSelection;
  readonly readSelection?: () => ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  /** For a draft that going back to the route alone does not show, such as one on another tab. */
  readonly onOpen?: () => void;
  readonly recordingHandler?: VoiceInputTarget["recordingHandler"];
  readonly onChangeDraftMessage: (value: string, selection: ComposerEditorSelection) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const route = useRoute();
  const messages = useMessages();
  const gt = useGT();
  const plainWords = useAtomValue(plainWordsAtom);
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, session]),
  );

  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- a send or an edit, from wherever it comes, ends the note for good
  useEffect(() => {
    draftChanged(input.ownerKey, input.draftText);
  }, [input.ownerKey, input.draftText]);

  const startRecording = useCallback(
    function run(deleteKept: boolean) {
      const captured = latestInput.current;
      const { ownerKey } = captured;
      if (
        !mounted.current ||
        !ownerKey ||
        ownerKey !== input.ownerKey ||
        captured.disabled ||
        captured.hidden ||
        !session.getSnapshot().focusedOwners.has(ownerKey)
      )
        return;
      // The words were taken back, so the mic starts anew. Only "Use plain words" brings them back.
      if (session.getSnapshot().state.errorCode === "nothing-to-write") session.controller.cancel();
      const ownsDraft = () => mounted.current && latestInput.current.ownerKey === ownerKey;
      // Recording elsewhere, or as raw sound, deletes the recording kept for Retry.
      if (
        !deleteKept &&
        session.controller.holdsRecording &&
        (session.ownerKey !== ownerKey || captured.recordingHandler)
      ) {
        void Dialog.confirm({
          title: gt`A recording is still waiting. Delete it and start a new one?`,
          confirmText: gt`Delete`,
          destructive: true,
          onConfirm: () => run(true),
        });
        return;
      }
      forgetPlainWords();
      void session.start({
        ...createVoiceInputTarget(
          ownerKey,
          captured.readDraftMessage,
          (text, selection) => {
            captured.onChangeDraftMessage(text, selection);
            const plain = landPlainWords(ownerKey, text);
            if (plain) {
              const said = resolveMarkedText(plainWordsMessage(plain).i18nMessage, messages);
              AccessibilityInfo.announceForAccessibility(said);
            }
            if (ownsDraft()) {
              latestInput.current.onChangeSelection(selection);
            }
          },
          () =>
            (ownsDraft() ? latestInput.current : captured).readSelection?.() ?? captured.selection,
        ),
        readResetGeneration: captured.readResetGeneration,
        waitForDraft: captured.waitForDraft,
        label: captured.label,
        recordingHandler: captured.recordingHandler ?? null,
        open: () => {
          captured.onOpen?.();
          // The inspector's private stack can still report its thread after the pane closes.
          const root = rootNavigationRef.getRootState();
          if (!root) return;
          const { routes, index } = root;
          // Reopening a recording creates a new route key. Sidebar selection can also reuse
          // the old key for another thread, so match the draft before popping to it.
          const at = routes.findLastIndex((entry) => {
            if (entry.key === route.key && (entry.params === route.params || ownsDraft()))
              return true;
            if (entry.name === "Issue" && route.name === "Issue") {
              const key = selectedIssueKeyOf(route.params);
              return key !== null && selectedIssueKeyOf(entry.params) === key;
            }
            if (entry.name !== "Thread" || route.name !== "Thread") return false;
            const current = entry.params as ReactNavigation.RootParamList["Thread"];
            const original = route.params as ReactNavigation.RootParamList["Thread"];
            if (isNewTaskDraftKey(ownerKey)) return current?.draft?.draftId === ownerKey;
            return (
              original?.threadId !== undefined &&
              current?.threadId === original.threadId &&
              current.environmentId === original.environmentId
            );
          });
          if (at !== -1) {
            if (at !== index) rootNavigationRef.dispatch(StackActions.pop(index - at));
            return;
          }
          // Project picker routes create a new draft unless we reopen the one they created.
          const params =
            route.name === "Thread" && isNewTaskDraftKey(ownerKey)
              ? { draft: { draftId: ownerKey } }
              : route.params;
          rootNavigationRef.dispatch(StackActions.push(route.name, params));
        },
      });
    },
    [gt, input.ownerKey, messages, route.key, route.name, route.params, session],
  );
  const start = useCallback(() => startRecording(false), [startRecording]);
  const owns = global.ownerKey === input.ownerKey;
  const globalNote = !global.ownerFocused && global.state.errorCode === "no-speech";
  const state = owns && !globalNote ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  const sendPending =
    global.pendingSendOwnerKey !== null && global.pendingSendOwnerKey === input.ownerKey;
  const isAvailable =
    isBusy || ((global.isAvailable || !!input.recordingHandler) && !global.isBusy);
  const micVisible =
    isAvailable && !isBusy && input.ownerKey !== null && !input.hidden && !input.recordingHandler;
  const prewarmConnection = useAtomValue(voicePrewarmConnectionAtom);
  useFocusEffect(
    useCallback(() => {
      if (micVisible && prewarmConnection) {
        prewarmVoiceDestination(prewarmConnection, () =>
          appAtomRegistry.get(voiceInputAvailableAtom),
        );
      }
    }, [micVisible, prewarmConnection]),
  );
  const plain = plainWordsFor(plainWords, input.ownerKey, input.draftText);
  const plainWordsNotice =
    plain && state.phase === "idle"
      ? resolveMarkedText(plainWordsMessage(plain).i18nMessage, messages)
      : null;
  return {
    plainWordsNotice,
    dictationEdit: session.dictationEditFor(input.ownerKey),
    isAvailable,
    state,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    draftHadText: owns && global.draftHadText,
    rawAudio: owns && global.rawAudio,
    isBusy,
    freezesEditor: isBusy && (!input.readResetGeneration || sendPending),
    canApplySuggestion: () =>
      !latestInput.current.disabled &&
      latestInput.current.ownerKey === input.ownerKey &&
      session.getSnapshot().pendingSendOwnerKey !== input.ownerKey,
    blocksSubmission: isBusy,
    start,
    stop: global.stop,
    cancel: global.cancel,
    discard: useCallback(() => session.cancel(input.ownerKey), [session, input.ownerKey]),
    sendPending,
    /** Finishes dictation and calls `send` once the transcript is in the draft. */
    queueSend: (send: () => void) =>
      input.ownerKey !== null && session.queueSend(input.ownerKey, send),
  };
}
