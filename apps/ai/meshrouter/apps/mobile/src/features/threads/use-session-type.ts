import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@meshrouter/client-runtime/environment";
import {
  NORMAL_SESSION_TYPE,
  sessionTypeChoices,
  sessionTypeFromChoice,
} from "@meshrouter/client-runtime/session-types";
import { atomCommandFailureMessage } from "@meshrouter/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

export interface SessionTypeOption {
  readonly id: string;
  readonly label: string;
  readonly description: string | undefined;
  readonly selected: boolean;
  /** A file that cannot be used; its description says why. */
  readonly disabled?: boolean;
}

/** What the thread can work as, or null where its server has no session types. */
export function useSessionTypeOptions(props: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly sessionType: string | null;
  /** Read the files behind the choices, not only the one a thread already chose. */
  readonly listing: boolean;
}): ReadonlyArray<SessionTypeOption> | null {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, projectId, sessionType } = props;
  const supported =
    useAtomValue(environmentServerConfigsAtom, (configs) =>
      environmentId === null
        ? undefined
        : configs.get(environmentId)?.environment.capabilities.sessionTypes,
    ) === true;
  const listed = useEnvironmentQuery(
    supported && environmentId && (props.listing || sessionType?.includes(":") === true)
      ? projectEnvironment.sessionTypes({ environmentId, input: { projectId } })
      : null,
  ).data;
  if (!supported) return null;
  const value = sessionType ?? NORMAL_SESSION_TYPE;
  const choices = sessionTypeChoices(listed?.types, sessionType).map((choice) => ({
    id: choice.value,
    // A person's own words stay as written; only the built-in types are translated.
    label: choice.source === null ? m(choice.label) : choice.label,
    description: choice.missing
      ? gt`File not found. Works as Normal.`
      : choice.source === null
        ? m(choice.description)
        : (choice.description ??
          (choice.source === "project" ? gt`From this project` : gt`From this computer`)),
    selected: choice.value === value,
  }));
  const problems = (listed?.problems ?? []).map(({ path, message, source }) => ({
    id: `problem:${path}`,
    label: path.split(/[\\/]/).at(-1) ?? path,
    description:
      source === undefined
        ? message
        : `${source === "project" ? gt`From this project` : gt`From this computer`}: ${message}`,
    selected: false,
    disabled: true,
  }));
  return [...problems, ...choices];
}

/** Records a thread's pick on its server and shows it while that is on its way. */
export function useThreadSessionType(thread: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly sessionType: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const setSessionType = useAtomCommand(threadEnvironment.setSessionType, { reportFailure: false });
  const { environmentId, threadId, sessionType } = thread;
  const threadKey = scopedThreadKey({ environmentId, threadId });
  // The pick belongs to one thread, and it ends for good once that thread's value changes.
  const [picked, setPicked] = useState<{
    thread: string;
    over: string | null;
    value: string | null;
  } | null>(null);
  const pending = picked?.thread === threadKey && picked.over === sessionType ? picked : null;
  if (picked !== pending) setPicked(null);
  return {
    sessionType: pending === null ? sessionType : pending.value,
    update: (choice: string) => {
      const next = sessionTypeFromChoice(choice);
      const pick = { thread: threadKey, over: sessionType, value: next };
      setPicked(pick);
      void setSessionType({ environmentId, input: { threadId, sessionType: next } }).then(
        (result) => {
          if (result._tag === "Success") return;
          setPicked((current) => (current === pick ? null : current));
          Dialog.alert(
            gt`Could not change what this chat works as`,
            atomCommandFailureMessage(result, m),
          );
        },
      );
    },
  };
}
