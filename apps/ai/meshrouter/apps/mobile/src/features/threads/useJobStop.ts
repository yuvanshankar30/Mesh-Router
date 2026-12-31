import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { planJobStop, type JobStopTarget } from "@meshrouter/client-runtime/state/job-tree";
import { AuthOrchestrationOperateScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { part, plural, useGT } from "gt-react-native";
import { useState, useContext } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentServerConfig } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/** "Stop all" for a job, or null when there is nothing the viewer may stop. Asks first. */
export function useJobStop(props: {
  readonly environmentId: EnvironmentId;
  readonly targets: ReadonlyArray<JobStopTarget>;
  readonly unstoppable: number;
  /** The chat itself, when its own reply and commands stop too. */
  readonly chat?: ThreadId | undefined;
  readonly wholeJob?: boolean;
  readonly requestRef?: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
}): { readonly stopping: boolean; readonly onPress: () => void } | null {
  const gt = useGT();
  const serverStopsWholeJob =
    useEnvironmentServerConfig(props.environmentId)?.environment.capabilities.wholeJobStop === true;
  const registry = useContext(RegistryContext);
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
    if (props.wholeJob && props.requestRef !== undefined) {
      const lead = registry.get(environmentThreadShells.jobLeadRefAtom(props.requestRef));
      if (
        lead.environmentId !== targets[0]?.environmentId ||
        lead.threadId !== targets[0]?.input.threadId
      ) {
        setStopping(false);
        Dialog.alert(gt`The job changed. Try again.`);
        return;
      }
    }
    const results = await Promise.all(
      targets.map(({ environmentId, ...target }) =>
        target.kind === "workflow"
          ? stopWorkflow({ environmentId, input: target.input })
          : interruptTurn({ environmentId, input: target.input }),
      ),
    ).finally(() => setStopping(false));
    if (results.some((result) => result._tag === "Failure")) {
      Dialog.alert(
        props.wholeJob
          ? gt`Could not stop the job`
          : stopsChat
            ? gt`Could not stop everything`
            : gt`Could not stop every agent`,
      );
    } else if (props.wholeJob && !serverStopsWholeJob) {
      Dialog.alert(
        gt`This computer runs an older version, so some helpers may still run. Stop them one by one.`,
      );
    } else if (props.wholeJob && props.requestRef !== undefined) {
      const lead = registry.get(environmentThreadShells.jobLeadRefAtom(props.requestRef));
      const { unstoppable } = planJobStop(
        registry.get(environmentThreadShells.jobTreeAtom(lead)),
        [],
        { includeRoot: true },
      );
      if (unstoppable > 0) Dialog.alert(gt`Some agents could not be reached to stop.`);
    }
  };

  const count = props.unstoppable;
  const question = props.wholeJob
    ? gt`The lead and its helpers will be asked to stop.`
    : !stopsChat
      ? gt`Every running agent in this job stops. This chat's own reply keeps going.`
      : agents.length === 0
        ? gt`This chat's reply and its commands stop.`
        : gt`Every running agent in this job stops, and so do this chat's reply and its commands.`;
  return {
    stopping,
    onPress: () => {
      if (stopping) return;
      Dialog.confirm({
        title: props.wholeJob
          ? gt`Stop the whole job?`
          : stopsChat
            ? gt`Stop background work`
            : gt`Stop all agents?`,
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
