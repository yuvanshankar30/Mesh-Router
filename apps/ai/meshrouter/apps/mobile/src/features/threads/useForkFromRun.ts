import { scopeThreadRef } from "@meshrouter/client-runtime/environment";
import { isAtomCommandInterrupted } from "@meshrouter/client-runtime/state/runtime";
import { type EnvironmentId, type RunId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { shownThreadTitle } from "./shownThreadTitle";
import { waitForThreadShell, watchShownPage } from "./threadForkNavigation";

export function useForkFromRun(environmentId: EnvironmentId, sourceTitle: string) {
  const gt = useGT();
  const m = useMessages();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork from response");
  const selectDetail = useSelectWorkspaceDetail();
  const [busy, setBusy] = useState(false);
  const fork = ({ sourceThreadId, runId }: { sourceThreadId: ThreadId; runId: RunId }) => {
    if (busy) return;
    const targetThreadId = ThreadId.make(uuidv4());
    const stillOnSourcePage = watchShownPage();
    setBusy(true);
    void Haptics.selectionAsync();
    void forkFromRun({
      environmentId,
      input: {
        sourceThreadId,
        targetThreadId,
        runId,
        title: gt`${{ title: shownThreadTitle(sourceTitle, m) }} fork`,
        creationSource: "mobile",
      },
    })
      .then(async (result) => {
        if (isAtomCommandInterrupted(result)) return;
        if (result._tag !== "Success") {
          Dialog.alert(
            gt`Could not confirm fork`,
            gt`Reconnect and check the chat list before trying again.`,
          );
          return;
        }
        const targetThreadReady = await waitForThreadShell(
          scopeThreadRef(environmentId, targetThreadId),
        );
        if (!targetThreadReady) {
          Dialog.alert(
            gt`Fork created`,
            gt`Its chat data did not reach this client. Reconnect and try opening it from the chat list.`,
          );
          return;
        }
        if (!stillOnSourcePage()) return;
        selectDetail({
          name: "Thread",
          params: { environmentId, threadId: targetThreadId },
        });
      })
      .finally(() => setBusy(false));
  };
  return { fork, busy };
}
