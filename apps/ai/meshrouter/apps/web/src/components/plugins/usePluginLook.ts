import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { PluginContents, PluginDetail } from "@meshrouter/contracts/plugins";
import { useEffectEvent, useLayoutEffect, useState } from "react";

import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";

export interface PluginLook {
  /** What to list. While `known` is false these are at most the names its list gives. */
  readonly contents: PluginContents | null;
  /** Whether `contents` are the files that would come. */
  readonly known: boolean;
  /** The files are on their way, so there is nothing to agree to yet. */
  readonly reading: boolean;
  readonly pending: boolean;
  /** Why the files are not known, when nobody is reading them any more. */
  readonly error: string | null;
  /** Reads everything again. */
  readonly refresh: () => void;
  /** Reads everything again after the computer said that these files are not the ones any more. */
  readonly refuse: () => void;
}

/**
 * What is inside a plugin, as far as a person may rely on it: files of another commit than the one
 * shown, or that the computer refused, do not count until they are read again.
 */
export function usePluginLook({
  environmentId,
  itemId,
  detail,
  detailPending,
  detailError,
  canManage,
  onReload,
}: {
  readonly environmentId: EnvironmentId;
  readonly itemId: string;
  readonly detail: PluginDetail | null;
  readonly detailPending: boolean;
  readonly detailError: string | null;
  readonly canManage: boolean;
  readonly onReload: () => void;
}): PluginLook {
  const listed = detail?.contents ?? null;
  const unread = detail?.item.kind === "plugin" && listed?.complete !== true;
  // Looking into the files makes the computer fetch them, so only for a person who may install.
  const inspect = useEnvironmentQuery(
    canManage && unread
      ? pluginsEnvironment.inspect({ environmentId, input: { id: itemId } })
      : null,
  );
  const [refused, setRefused] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);

  const found = unread ? inspect.data : listed;
  const pending = detailPending || inspect.isPending;
  const failure = inspect.error ?? detailError;
  // The two answers are kept apart, so one can be about an older commit than the other.
  const apart =
    detail?.commit !== undefined && found?.commit !== undefined && found.commit !== detail.commit
      ? `${detail.commit} ${found.commit}`
      : null;
  const doubted =
    // Without a fixed commit, only the newest answer says anything.
    (unread && detail?.commit === undefined && inspect.error !== null) ||
    (refused !== null && found?.digest === refused && (pending || failure !== null));
  const known = found !== null && apart === null && !doubted;

  const refresh = () => {
    onReload();
    if (unread) inspect.refresh();
  };
  if (apart !== null && !pending && apart !== asked) setAsked(apart);
  const askAgain = useEffectEvent(refresh);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- asks the computer once per mismatch
  useLayoutEffect(() => {
    if (asked !== null) askAgain();
  }, [asked]);

  const reading = canManage && !known && (pending || (failure === null && apart === null));
  return {
    contents: known ? found : unread ? listed : null,
    known,
    reading,
    pending,
    error: known || reading ? null : failure,
    refresh,
    refuse: () => {
      setRefused(found?.digest ?? null);
      refresh();
    },
  };
}
