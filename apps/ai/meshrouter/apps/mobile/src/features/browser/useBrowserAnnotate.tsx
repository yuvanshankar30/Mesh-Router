import { browserAnnotationPayload } from "@meshrouter/client-runtime/preview/browser-annotation";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@meshrouter/contracts/preview";
import * as Clipboard from "expo-clipboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import {
  createGeneratedComposerImage,
  type DraftComposerImageAttachment,
} from "../../lib/composerImages";
import { uuidv4 } from "../../lib/uuid";
import { insertComposerDraftAnnotation } from "../../state/use-composer-drafts";
import { BrowserAnnotateBar } from "./BrowserAnnotateBar";
import { browserTabUrl } from "./browserTabs";
import type { AnnotateCommand, AnnotateMessage, AnnotateState } from "./preview-stream-marks";
import type { PreviewStreamRef } from "./PreviewStreamWebView";

/** Marks up a streamed tab with the toolbar below it, and puts the result in the thread's draft. */
export function useBrowserAnnotate({
  environmentId,
  threadId,
  tab,
  streaming,
  streamRef,
  onAttached,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null while nothing can be marked. */
  readonly tab: PreviewSessionSnapshot | null;
  readonly streaming: boolean;
  readonly streamRef: RefObject<PreviewStreamRef | null>;
  readonly onAttached: () => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const [openTabId, setOpenTabId] = useState<string | null>(null);
  const [state, setState] = useState<AnnotateState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = tab !== null && tab.tabId === openTabId;
  const pageUrl = tab ? browserTabUrl(tab) : "";

  // A page view that had to start over is asked again; one that runs only learns the address.
  const start = useEffectEvent((url: string) =>
    streamRef.current?.annotate({
      do: "start",
      pageUrl: url,
      hadMarks: state?.hasMarks === true,
    }),
  );
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- tells the WebView's viewer whether to show its marks layer and which address it is on
  useEffect(() => {
    if (!streaming) return;
    if (active) start(pageUrl);
    else streamRef.current?.annotate({ do: "stop" });
  }, [active, streaming, pageUrl, streamRef]);

  const command = (next: AnnotateCommand) => {
    setNotice(null);
    if (next.do === "picture") setBusy(true);
    streamRef.current?.annotate(next);
  };
  const close = () => {
    setOpenTabId(null);
    setState(null);
    setNotice(null);
    setBusy(false);
  };

  const askNote = (id: string) =>
    void Dialog.prompt({
      title: gt`Text note`,
      initialValue: "",
      confirmText: gt({ context: "verb, puts a note on the page" })`Add`,
      onConfirm: (text) => command({ do: "note", id, text }),
      onCancel: () => command({ do: "note", id, text: "" }),
    });

  const finish = async (message: Extract<AnnotateMessage, { type: "marked" }>) => {
    if (message.purpose === "copy") {
      const copied =
        message.picture !== null &&
        (await Clipboard.setImageAsync(message.picture).then(
          () => true,
          () => false,
        ));
      setBusy(false);
      setNotice(
        resolveMessage(copied ? msg("Picture copied") : msg("Could not copy the picture.")),
      );
      return;
    }
    const id = uuidv4();
    let picture: DraftComposerImageAttachment | null = null;
    if (message.picture !== null) {
      picture = await createGeneratedComposerImage({
        name: `preview-annotation-${id}.jpg`,
        base64: message.picture,
        mimeType: "image/jpeg",
      }).catch(() => null);
    }
    setBusy(false);
    const annotation = browserAnnotationPayload({
      id,
      createdAt: new Date().toISOString(),
      pageUrl,
      pageTitle: !tab || tab.navStatus._tag === "Idle" ? null : tab.navStatus.title,
      marks: message.marks,
      screenshot: null,
    });
    if (!insertComposerDraftAnnotation(`${environmentId}:${threadId}`, annotation, picture)) {
      Dialog.alert(
        resolveMessage(msg("Too many context items")),
        resolveMessage(msg("Remove some context from the draft and try again.")),
      );
      return;
    }
    close();
    onAttached();
  };

  const onMessage = (message: AnnotateMessage) => {
    switch (message.type) {
      case "marks":
        setState(message);
        setNotice(null);
        setBusy(false);
        return;
      case "marksCleared":
        setNotice(
          {
            "page-changed": gt`The page changed, so its marks were cleared.`,
            "page-resized": gt`The page size changed, so its marks were cleared.`,
            "page-scrolled": gt`The page scrolled, so its marks were cleared.`,
            "frame-scrolled": gt`Marks on a part of the page from another site were cleared, because it scrolled.`,
            "element-gone": gt`A mark was removed because its element left the page.`,
            "view-restarted": gt`The browser view started again, so its marks were cleared.`,
          }[message.reason],
        );
        return;
      case "note":
        return askNote(message.id);
      case "unreadable":
        return setNotice(gt`Could not read that part of the page. Try again.`);
      case "marked":
        void finish(message);
    }
  };

  return {
    active,
    open: () => {
      setState(null);
      setOpenTabId(tab?.tabId ?? null);
    },
    onMessage,
    bar: active ? (
      <BrowserAnnotateBar
        state={state}
        notice={notice}
        busy={busy || !streaming}
        onCommand={command}
        onClose={close}
      />
    ) : null,
  };
}
