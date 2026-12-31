import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import { worstHostPressureLevel } from "@meshrouter/contracts/resourceTelemetry";
import { T, useGT } from "gt-react";
import { FolderIcon, StickyNoteIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { environmentHostPressureAtom, environmentPresentations } from "~/state/presentation";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./threadDetailsPanelStyles";

/** Whether the chat's computer answers, and how loaded it says it is. */
export function ThreadPanelMachineStatus({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const phase = useAtomValue(
    environmentPresentations.presentationAtom(environmentId),
    (presentation) => presentation?.connection.phase ?? null,
  );
  const level = useAtomValue(environmentHostPressureAtom, (pressures) => {
    const pressure = pressures.get(environmentId);
    return pressure === undefined ? "none" : worstHostPressureLevel(pressure);
  });
  if (phase === null) return null;
  const online = phase === "connected";
  return (
    <span className="ms-auto flex shrink-0 items-center gap-1.5 ps-2 text-xs text-muted-foreground">
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          !online
            ? "bg-muted-foreground/50"
            : level === "severe"
              ? "bg-error"
              : level === "elevated"
                ? "bg-warning"
                : "bg-success",
        )}
      />
      {!online ? (
        phase === "connecting" || phase === "reconnecting" ? (
          <T>Connecting…</T>
        ) : (
          <T>Offline</T>
        )
      ) : level === "severe" ? (
        <T context="a computer with too much work">Overloaded</T>
      ) : level === "elevated" ? (
        <T context="a computer with a lot of work">Busy</T>
      ) : (
        <T context="a computer that answers">Online</T>
      )}
    </span>
  );
}

export interface ThreadPanelFolder {
  readonly path: string;
  readonly name: string;
}

/** The folder the chat works in, then its other repositories, by name with the path beside it. */
export function ThreadPanelFolders({
  folders,
  onOpen,
}: {
  readonly folders: ReadonlyArray<ThreadPanelFolder>;
  /** Opens the first folder, the only one the Files panel can show. */
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  if (folders.length === 0) return null;
  return (
    <div className="flex flex-col">
      {folders.map((folder, index) => {
        const content = (
          <>
            <FolderIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className="max-w-[60%] shrink-0 truncate">{folder.name}</span>
            <span className="flex min-w-0 flex-1 text-xs text-muted-foreground">
              <MiddleTruncate value={folder.path} className="min-w-0 flex-1" />
            </span>
          </>
        );
        return index === 0 ? (
          <ThreadDetailsControl
            key={folder.path}
            aria-label={gt`Browse files in ${{ folder: folder.name }}`}
            onClick={onOpen}
          >
            {content}
          </ThreadDetailsControl>
        ) : (
          <div
            key={folder.path}
            className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}

/** The folder's own instruction files. Which one an agent reads is up to its harness, so both show. */
export function ThreadPanelInstructions({
  environmentId,
  cwd,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly onOpen: (path: string) => void;
}) {
  const claude = useProjectFileQuery(environmentId, cwd, "CLAUDE.md");
  const agents = useProjectFileQuery(environmentId, cwd, "AGENTS.md");
  const files = [claude, agents].flatMap(({ data }) => (data ? [data.relativePath] : []));
  if (files.length === 0) return null;
  return (
    <div className="flex flex-col">
      {files.map((file) => (
        <ThreadDetailsControl key={file} onClick={() => onOpen(file)}>
          <StickyNoteIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            <T>Instructions</T>
          </span>
          <span className="ms-auto shrink-0 ps-2 text-xs text-muted-foreground">{file}</span>
        </ThreadDetailsControl>
      ))}
    </div>
  );
}

export interface ThreadPanelModel {
  readonly driver: ProviderDriverKind;
  readonly account: string;
  readonly accentColor: string | undefined;
  /** Set for an API account: draw its provider's logo, like the model picker rail. */
  readonly apiProviderId?: string | undefined;
  readonly model: string;
}

export function ThreadPanelModelRow({
  model,
  onOpenPicker,
}: {
  readonly model: ThreadPanelModel;
  /** Absent where this viewer cannot change the model. */
  readonly onOpenPicker: (() => void) | undefined;
}) {
  const gt = useGT();
  const content = (
    <>
      <ProviderInstanceIcon
        driverKind={model.driver}
        displayName={model.account}
        accentColor={model.accentColor}
        apiProviderId={model.apiProviderId}
        showBadge={false}
        size="compact"
        className="size-4 shrink-0"
      />
      <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
        {model.model}
      </span>
      <span className="ms-auto max-w-[50%] shrink-0 truncate ps-2 text-xs text-muted-foreground">
        {model.account}
      </span>
    </>
  );
  return onOpenPicker ? (
    <ThreadDetailsControl
      aria-label={gt`Change model: ${{ model: model.model }}, ${{ account: model.account }}`}
      onClick={onOpenPicker}
    >
      {content}
    </ThreadDetailsControl>
  ) : (
    <div className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}>{content}</div>
  );
}
