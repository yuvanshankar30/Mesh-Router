import { scopeThreadRef } from "@meshrouter/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { useState } from "react";

import { useComposerDraftStore } from "../composerDraftStore";
import { isElectron } from "../env";
import { createChatCanvasStore } from "./chat/canvasStore";
import { ChatCanvas } from "./chat/ChatCanvas";
import { ComposerSurface } from "./chat/ComposerSurface";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

// No thread has this id, so the canvas keeps the room a new chat gives its details card.
const NEW_CHAT_REF = scopeThreadRef(EnvironmentId.make("home"), ThreadId.make("home"));

/** The saved draft that is about to open again, as its details card may have been closed. */
function savedNewChatRef() {
  const [latest] = Object.values(useComposerDraftStore.getState().draftThreadsByThreadKey)
    .filter((draft) => draft.promotedTo == null && draft.group === undefined)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return latest ? scopeThreadRef(latest.environmentId, latest.threadId) : NEW_CHAT_REF;
}

/**
 * Stands where the new chat is about to open, with its composer's outline, so the page is never
 * empty and nothing moves when the real one arrives. Follows ChatView's new-chat layout.
 */
export function HomeFrame() {
  const [threadRef] = useState(savedNewChatRef);
  const [canvasStore] = useState(createChatCanvasStore);
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      aria-hidden
      data-home-frame
    >
      <WorkspacePageHeader electron={isElectron} />
      <ChatCanvas
        store={canvasStore}
        threadRef={threadRef}
        preview={null}
        composerOverlayElement={overlay}
        rightPanelOpen={false}
      >
        <div
          ref={setOverlay}
          className="pointer-events-none absolute inset-0 flex flex-col before:basis-[max(0px,calc(50%-5rem))] *:shrink-0 [@media(max-height:34rem)]:before:basis-[max(0px,calc(100%-12rem))]"
        >
          <div className="chat-composer-lane w-full">
            <div className="mx-auto w-full max-w-(--chat-content-max-width)">
              <ComposerSurface.Shell contextRow>
                <ComposerSurface.Host>
                  <div className="h-28.5 sm:h-28" />
                </ComposerSurface.Host>
                <div className="h-9 sm:h-8" />
              </ComposerSurface.Shell>
            </div>
          </div>
        </div>
      </ChatCanvas>
    </SidebarInset>
  );
}
