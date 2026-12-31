import { useAtomValue } from "@effect/atom-react";
import {
  NORMAL_SESSION_TYPE,
  type SessionTypeChoice,
  sessionTypeChoices,
  sessionTypeFromChoice,
} from "@meshrouter/client-runtime/session-types";
import { scopedThreadKey } from "@meshrouter/client-runtime/environment";
import { thrownErrorMessage } from "@meshrouter/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@meshrouter/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@meshrouter/contracts/baseSchemas";
import type { ScopedThreadRef } from "@meshrouter/contracts/environment";
import type { SessionTypesListResult } from "@meshrouter/contracts/sessionType";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { MenuGroupLabel, MenuRadioGroup, MenuRadioItem, MenuRadioItemIndicator } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { PickerFooterMenu } from "./PickerFooterMenu";

export interface ComposerSessionType {
  readonly value: string;
  readonly choices: ReadonlyArray<SessionTypeChoice>;
  readonly problems: SessionTypesListResult["problems"];
  readonly onChange: (value: string) => void;
}

/** What the composer's thread works as, or null where its server has no session types. */
export function useComposerSessionType(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  sessionType: string | null;
  /** The draft that holds the choice until its first message, else the thread that does. */
  target: DraftId | ScopedThreadRef;
  /** Read the files behind the choices. The picker is open. */
  listing: boolean;
}): ComposerSessionType | null {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, projectId, sessionType, target } = props;
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.sessionTypes === true,
  );
  const setThreadSessionType = useOrchestrationCommand(threadEnvironment.setSessionType, {
    reportFailure: false,
  });
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const targetKey = typeof target === "string" ? target : scopedThreadKey(target);
  // Shows the pick while the server records it. This component stays mounted between threads, so
  // the pick belongs to one thread, and it ends for good once that thread's value changes.
  const [picked, setPicked] = useState<{
    target: string;
    over: string | null;
    value: string;
  } | null>(null);
  const pending =
    picked?.target === targetKey && picked.over === sessionType ? picked.value : undefined;
  if (picked !== null && pending === undefined) setPicked(null);
  // A closed picker needs the list only to name a chosen file.
  const listed = useEnvironmentQueryData(
    supported && (props.listing || sessionType?.includes(":") === true)
      ? projectEnvironment.sessionTypes({ environmentId, input: { projectId } })
      : null,
  );
  if (!supported) return null;
  const value = pending ?? sessionType ?? NORMAL_SESSION_TYPE;
  return {
    value,
    choices: sessionTypeChoices(listed?.types, sessionTypeFromChoice(value)),
    problems: listed?.problems ?? [],
    onChange: (next) => {
      if (next === value) return;
      const nextType = sessionTypeFromChoice(next);
      if (typeof target === "string") {
        setDraftThreadContext(target, { sessionType: nextType });
        return;
      }
      const pick = { target: targetKey, over: sessionType, value: next };
      setPicked(pick);
      void setThreadSessionType({
        environmentId,
        input: { threadId: target.threadId, sessionType: nextType },
      }).then((result) => {
        if (result._tag === "Success") return;
        setPicked((current) => (current === pick ? null : current));
        if (isAtomCommandInterrupted(result)) return;
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not change what this chat works as`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("Try again.")),
          }),
        );
      });
    },
  };
}

/** A person's own words stay as written; only the built-in types are translated. */
export function useSessionTypeCopy() {
  const m = useMessages();
  return (choice: SessionTypeChoice) => ({
    label: choice.source === null ? m(choice.label) : choice.label,
    description: choice.source === null ? m(choice.description) : choice.description,
  });
}

export function SessionTypeMenu(props: { sessionType: ComposerSessionType }) {
  const gt = useGT();
  const copy = useSessionTypeCopy();
  const { value, choices, problems, onChange } = props.sessionType;
  const current = choices.find((choice) => choice.value === value);
  if (!current) return null;
  const name = copy(current).label;
  return (
    <PickerFooterMenu
      align="start"
      ariaLabel={gt`Works as: ${{ name }}`}
      checkedSelector='[role="menuitemradio"][aria-checked="true"]'
      triggerContent={
        <>
          <span className="shrink-0">
            <T context="label before what kind of work a chat does, such as Research">Works as</T>
          </span>
          <span dir="auto" className="max-w-32 truncate text-foreground">
            {name}
          </span>
          <ChevronUpIcon aria-hidden="true" className="size-3 shrink-0" />
        </>
      }
    >
      {problems.map((problem) => (
        <p key={problem.path} className="w-72 max-w-full px-2 py-1 text-warning-foreground text-xs">
          {problem.source === "project" ? (
            <T>From this project</T>
          ) : problem.source === "computer" ? (
            <T>From this computer</T>
          ) : null}
          {problem.source === undefined ? null : ": "}
          <bdi>{problem.path.split(/[\\/]/).at(-1)}</bdi>: {problem.message}
        </p>
      ))}
      <MenuRadioGroup
        aria-label={gt({
          context: "label before what kind of work a chat does, such as Research",
        })`Works as`}
        value={value}
        onValueChange={(next: string) => onChange(next)}
        className="w-72 max-w-full"
      >
        {choices.map((choice, index) => {
          const { label, description } = copy(choice);
          return (
            <div key={choice.value}>
              {choice.source !== null && choices[index - 1]?.source !== choice.source ? (
                <MenuGroupLabel>
                  {choice.source === "project" ? (
                    <T>From this project</T>
                  ) : (
                    <T>From this computer</T>
                  )}
                </MenuGroupLabel>
              ) : null}
              <MenuRadioItem value={choice.value} label={label} closeOnClick>
                <span className="flex items-center gap-3">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span dir="auto" className="truncate">
                      {label}
                    </span>
                    {choice.missing || description ? (
                      <span dir="auto" className="line-clamp-2 text-muted-foreground text-xs">
                        {choice.missing ? gt`File not found. Works as Normal.` : description}
                      </span>
                    ) : null}
                  </span>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            </div>
          );
        })}
      </MenuRadioGroup>
    </PickerFooterMenu>
  );
}
