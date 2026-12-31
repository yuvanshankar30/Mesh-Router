import {
  THREAD_PANEL_ROWS_VISIBLE,
  threadOutputs,
  type ThreadOutput,
} from "@meshrouter/client-runtime/state/thread-panel";
import type { ScopedThreadRef } from "@meshrouter/contracts/environment";
import { useGT } from "gt-react";
import { ImageIcon } from "lucide-react";
import { useState } from "react";

import { useTheme } from "~/hooks/useTheme";
import { useQuietThreadProjection } from "~/state/entities";
import { MiddleTruncate } from "../ui/middle-truncate";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { ThreadDetailsControl, ThreadDetailsMoreButton } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./threadDetailsPanelStyles";

/** Files and pictures the chat made or sent, as far back as its loaded history goes. */
export function ThreadPanelOutputs({
  threadRef,
  onOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpen: (output: ThreadOutput) => void;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const [expanded, setExpanded] = useState(false);
  const outputs = projection === null ? [] : threadOutputs(projection);
  if (outputs.length === 0) return null;
  const hidden = outputs.length - THREAD_PANEL_ROWS_VISIBLE;
  return (
    <ThreadDetailsSection
      headingId="thread-details-outputs-heading"
      title={gt({ context: "files and pictures a chat made" })`Outputs`}
    >
      <div className="flex flex-col">
        {(expanded ? outputs : outputs.slice(0, THREAD_PANEL_ROWS_VISIBLE)).map((output) => (
          <ThreadDetailsControl
            key={output.key}
            aria-label={gt`Open ${{ name: output.name }}`}
            onClick={() => onOpen(output)}
          >
            {output.kind === "image" ? (
              <ImageIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            ) : (
              <PierreEntryIcon
                pathValue={output.name}
                kind="file"
                theme={resolvedTheme}
                className="size-4"
              />
            )}
            <MiddleTruncate value={output.name} className="min-w-0 flex-1" />
          </ThreadDetailsControl>
        ))}
        {hidden > 0 ? (
          <ThreadDetailsMoreButton
            expanded={expanded}
            remaining={hidden}
            onToggle={() => setExpanded(!expanded)}
          />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
