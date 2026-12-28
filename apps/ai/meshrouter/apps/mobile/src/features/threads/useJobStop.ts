import { useAtomValue } from "@effect/atom-react";
import type { JobStopTarget } from "@t3tools/client-runtime/state/job-tree";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/** "Stop all" for a job, or null when there is nothing the viewer may stop. Asks first. */
export function useJobStop(props: {
  readonly environmentId: EnvironmentId;
  readonly targets: ReadonlyArray<JobStopTarget>;
  readonly unstoppable: number;
  /** The chat itself, when its own reply and commands stop too. */
  readonly chat?: ThreadId | undefined;
}): { readonly stopping: boolean; readonly onPress: () => void } | null {
  const gt = useGT();
  const canStopWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(props.environmentId),
  );
  const canInterrupt = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const stopWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const [stopping, setStopping] = useState(false);

  const { chat } = props;
  const agents = props.targets.filter((target) =>
    target.kind === "workflow" ? canStopWorkflow : canInterrupt,
  );
  const stopsChat = chat !== undefined && canInterrupt;
  // First, as every parent is.
  const targets: ReadonlyArray<JobStopTarget> = stopsChat
    ? [{ kind: "thread", environmentId: props.environmentId, input: { threadId: chat } }, ...agents]
    : agents;
  if (targets.length === 0) return null;

  const stop = async () => {
    setStopping(true);
    // Sent in order, parents first, so a stopped parent starts no new helper.
    const results = await Promise.all(
      targets.map(({ environmentId, ...target }) =>
        target.kind === "workflow"
          ? stopWorkflow({ environmentId, input: target.input })
          : interruptTurn({ environmentId, input: target.input }),
      ),
    ).finally(() => setStopping(false));
    if (results.some((result) => result._tag === "Failure")) {
      Dialog.alert(stopsChat ? gt`Could not stop everything` : gt`Could not stop every agent`);
    }
  };

  const count = props.unstoppable;
  const question = !stopsChat
    ? gt`Every running agent in this job stops. This chat's own reply keeps going.`
    : agents.length === 0
      ? gt`This chat's reply and its commands stop.`
      : gt`Every running agent in this job stops, and so do this chat's reply and its commands.`;
  return {
    stopping,
    onPress: () => {
      if (stopping) return;
      Dialog.confirm({
        title: stopsChat ? gt`Stop background work` : gt`Stop all agents?`,
        message:
          count === 0
            ? question
            : `${question} ${gt`${plural(
                { count },
                {
                  one: part`${{ count }} agent can't be stopped from here.`,
                  other: part`${{ count }} agents can't be stopped from here.`,
                },
              )}`}`,
        confirmText: gt({ context: "verb, confirm button" })`Stop`,
        destructive: true,
        onConfirm: () => void stop(),
      });
    },
  };
}
