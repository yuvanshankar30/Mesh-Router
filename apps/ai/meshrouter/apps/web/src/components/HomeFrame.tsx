import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";

import { isElectron } from "../env";
import { createChatCanvasStore } from "./chat/canvasStore";
import { ChatCanvas } from "./chat/ChatCanvas";
import { ComposerSurface } from "./chat/ComposerSurface";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

// No thread has this id, so the canvas keeps the room a new chat gives its details card.
const NEW_CHAT_REF = scopeThreadRef(EnvironmentId.make("home"), ThreadId.make("home"));

/**
 * Stands where the new chat is about to open, with its composer's outline, so the page is never
 * empty and nothing moves when the real one arrives. Follows ChatView's new-chat layout.
 */
export function HomeFrame() {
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
        threadRef={NEW_CHAT_REF}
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
