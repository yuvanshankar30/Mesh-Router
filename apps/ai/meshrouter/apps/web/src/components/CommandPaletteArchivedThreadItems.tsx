import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react";
import { ArchiveIcon } from "lucide-react";

import { useThreadActions } from "../hooks/useThreadActions";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { useEnvironments } from "../state/environments";
import {
  ADDON_ICON_CLASS,
  buildArchivedThreadItems,
  ITEM_ICON_CLASS,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

/** This submenu's group value; the palette fills it while the submenu is open. */
export const ARCHIVED_THREADS_GROUP = "archived-threads";

export function useCommandPaletteArchivedThreads(input: { readonly open: boolean }): {
  readonly item: CommandPaletteSubmenuItem | null;
  readonly groups: ReadonlyArray<CommandPaletteGroup>;
  readonly emptyStateMessage: string;
} {
  const gt = useGT();
  const messages = useMessages();
  const { environments } = useEnvironments();
  const { unarchiveThread } = useThreadActions();
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  // No ids, no requests: the archive loads only once the submenu is open.
  const { snapshots, error, isLoading } = useArchivedThreadSnapshots(
    input.open ? connected.map((environment) => environment.environmentId) : [],
  );

  const items = buildArchivedThreadItems(
    {
      snapshots: snapshots.map(({ environmentId, snapshot }) => ({
        environmentId,
        snapshot: {
          projects: snapshot.projects,
          threads: snapshot.threads.map((thread) => presentThreadShell(environmentId, thread)),
        },
      })),
      computerLabels:
        connected.length > 1
          ? new Map(connected.map((environment) => [environment.environmentId, environment.label]))
          : null,
      icon: <ArchiveIcon className={ITEM_ICON_CLASS} />,
      restoreThread: async (thread) => {
        const result = await unarchiveThread(thread, { navigate: true });
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          throw squashAtomCommandFailure(result);
        }
      },
    },
    messages,
  );

  return {
    item:
      connected.length === 0
        ? null
        : {
            kind: "submenu",
            value: "action:archived-threads",
            title: gt`Archived threads`,
            searchTerms: ["archived threads", "archive", "unarchive", "restore"],
            icon: <ArchiveIcon className={ITEM_ICON_CLASS} />,
            addonIcon: <ArchiveIcon className={ADDON_ICON_CLASS} />,
            groups: [{ value: ARCHIVED_THREADS_GROUP, label: "", items: [] }],
          },
    groups:
      items.length > 0
        ? [{ value: ARCHIVED_THREADS_GROUP, label: gt`Archived threads`, items }]
        : [],
    emptyStateMessage: isLoading
      ? gt`Loading archived threads…`
      : error
        ? gt`Couldn't load archived threads.`
        : gt`No archived threads.`,
  };
}
