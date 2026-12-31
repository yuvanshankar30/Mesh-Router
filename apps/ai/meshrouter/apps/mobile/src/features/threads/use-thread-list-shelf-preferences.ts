import { useAtomValue } from "@effect/atom-react";
import { toggleThreadGroupCollapse } from "@meshrouter/client-runtime/state/thread-groups";
import type { ThreadListGroupHeading } from "@meshrouter/client-runtime/state/thread-list";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePhoneChatList } from "../layout/workspace/usePhoneChatList";

/** Whether chats are grouped by project: off on a phone and on elsewhere, until someone chooses. */
export function resolveGroupByProject(saved: boolean | undefined, isPhoneList: boolean): boolean {
  return saved ?? !isPhoneList;
}

export function useThreadListShelfPreferences() {
  const isPhoneList = usePhoneChatList();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  const snoozedShelfExpanded =
    loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const settledShelfExpanded =
    loaded && preferencesResult.value.threadListSettledShelfExpanded === true;
  // Both ways order the other threads by time; the setting only picks where the working ones go.
  const workingShelfEnabled = loaded;
  const workingFirst = loaded && preferencesResult.value.workingShelfEnabled !== true;
  const workingShelfExpanded =
    loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const groupByProject =
    loaded && resolveGroupByProject(preferencesResult.value.boringSidebarEnabled, isPhoneList);
  const collapsedFolders = loaded
    ? preferencesResult.value.threadListCollapsedProjectFolders
    : null;
  const collapsedProjectFolderKeys = useMemo(
    () => new Set(collapsedFolders ?? []),
    [collapsedFolders],
  );
  const toggledGroups = loaded ? preferencesResult.value.threadListToggledGroups : null;
  const toggledGroupKeys = useMemo(() => new Set(toggledGroups ?? []), [toggledGroups]);

  // Transforms read optimistic state so same-frame presses toggle twice.
  const toggleSnoozedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true,
      }),
    });
  };
  const toggleSettledShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSettledShelfExpanded: current.threadListSettledShelfExpanded !== true,
      }),
    });
  };
  const toggleWorkingShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingShelfExpanded: current.threadListWorkingShelfExpanded !== true,
      }),
    });
  };
  const toggleGroupByProject = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        boringSidebarEnabled: !resolveGroupByProject(current.boringSidebarEnabled, isPhoneList),
      }),
    });
  };
  const toggleProjectFolder = (folderKey: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.threadListCollapsedProjectFolders ?? []);
        if (!next.delete(folderKey)) next.add(folderKey);
        return { threadListCollapsedProjectFolders: [...next] };
      },
    });
  };

  const toggleThreadGroup = ({ section, group }: ThreadListGroupHeading) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListToggledGroups: toggleThreadGroupCollapse(
          current.threadListToggledGroups ?? [],
          section,
          group.id,
        ),
      }),
    });
  };

  return {
    loaded,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingFirst,
    workingShelfExpanded,
    groupByProject,
    collapsedProjectFolderKeys,
    toggledGroupKeys,
    toggleGroupByProject,
    toggleThreadGroup,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleProjectFolder,
  } as const;
}
