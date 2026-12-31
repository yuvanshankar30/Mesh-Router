import {
  BUILT_IN_SESSION_TYPES,
  type BuiltInSessionType,
  type CustomSessionType,
} from "@meshrouter/contracts/sessionType";
import { type Msg, msg } from "gt-i18n";

/** Normal is the absence of a session type; pickers need a value for it. */
export const NORMAL_SESSION_TYPE = "normal";

const BUILT_IN: Record<
  typeof NORMAL_SESSION_TYPE | BuiltInSessionType,
  { readonly label: string | Msg; readonly description: string }
> = {
  normal: {
    label: msg({ context: "kind of work a chat does" })`Normal`,
    description: msg("Nothing added. The agent works as it always does."),
  },
  plan: {
    label: msg({ context: "kind of work a chat does" })`Plan`,
    description: msg("Looks around and writes a plan. No changes yet."),
  },
  implement: {
    label: msg({ context: "kind of work a chat does" })`Implement`,
    description: msg("Small changes, tested, with an honest report."),
  },
  research: {
    label: msg({ context: "kind of work a chat does" })`Research`,
    description: msg("Reads the sources, checks key claims and links them."),
  },
  orchestrate: {
    label: msg({ context: "kind of work a chat does" })`Orchestrate`,
    description: msg("Splits the job between helpers and checks their work."),
  },
};

export type SessionTypeChoice =
  | {
      readonly value: string;
      readonly source: null;
      readonly label: string | Msg;
      readonly description: string;
      readonly missing?: undefined;
    }
  | {
      readonly value: string;
      readonly source: CustomSessionType["source"];
      /** A person's own words: show them as written. */
      readonly label: string;
      readonly description: string | null;
      /** The thread names a file that is gone. It runs as Normal. */
      readonly missing?: true;
    };

const builtInChoice = (value: keyof typeof BUILT_IN): SessionTypeChoice => ({
  value,
  ...BUILT_IN[value],
  source: null,
});

/**
 * Normal, the built-in types, then a person's own files. `custom` is undefined until the server
 * answered, and a chosen file is only called missing once it has.
 */
export function sessionTypeChoices(
  custom: ReadonlyArray<CustomSessionType> | undefined,
  selected: string | null | undefined,
): ReadonlyArray<SessionTypeChoice> {
  const choices: ReadonlyArray<SessionTypeChoice> = [
    builtInChoice(NORMAL_SESSION_TYPE),
    ...BUILT_IN_SESSION_TYPES.map(builtInChoice),
    ...(custom ?? []).map((type) => ({
      value: type.id,
      label: type.name,
      description: type.description ?? null,
      source: type.source,
    })),
  ];
  if (selected == null || choices.some((choice) => choice.value === selected)) return choices;
  return [
    ...choices,
    {
      value: selected,
      label: selected.slice(selected.indexOf(":") + 1),
      description: null,
      source: selected.startsWith("project:") ? "project" : "computer",
      ...(custom === undefined ? {} : { missing: true as const }),
    },
  ];
}

export const sessionTypeFromChoice = (value: string): string | null =>
  value === NORMAL_SESSION_TYPE ? null : value;
