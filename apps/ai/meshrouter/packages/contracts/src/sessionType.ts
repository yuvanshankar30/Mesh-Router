import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * What a chat works as: standing instructions for the whole chat. Normal is the absence of one.
 * The other built-in types are plain ids; a person's own Markdown files are `computer:<file>` and
 * `project:<file>`, so a file can never replace a built-in type.
 */
export const BUILT_IN_SESSION_TYPES = ["plan", "implement", "research", "orchestrate"] as const;
export type BuiltInSessionType = (typeof BUILT_IN_SESSION_TYPES)[number];

export const SessionTypeId = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export type SessionTypeId = typeof SessionTypeId.Type;

/** A session type a person wrote. Its instructions stay on the server. */
export const CustomSessionType = Schema.Struct({
  id: SessionTypeId,
  name: TrimmedNonEmptyString,
  description: Schema.optional(TrimmedNonEmptyString),
  source: Schema.Literals(["computer", "project"]),
});
export type CustomSessionType = typeof CustomSessionType.Type;

export const SessionTypesListInput = Schema.Struct({ projectId: Schema.NullOr(ProjectId) });
export type SessionTypesListInput = typeof SessionTypesListInput.Type;

export const SessionTypesListResult = Schema.Struct({
  types: Schema.Array(CustomSessionType),
  /** Files in those folders that cannot be used, and why. */
  problems: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      message: Schema.String,
      source: Schema.optionalKey(Schema.Literals(["computer", "project"])),
    }),
  ),
});
export type SessionTypesListResult = typeof SessionTypesListResult.Type;
