import { AgentFeedbackKind, AgentFeedbackTrace } from "@meshrouter/contracts/agentFeedback";
import { otherToolName, OWN_MCP_SERVER_PATTERN } from "@meshrouter/contracts/mcpNames";
import { resolveMeshMcpToolId } from "@meshrouter/shared/meshMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "MeshRouter tool name, `meshrouter` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `mesh_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in the MeshRouter phone app, Settings > Maintenance, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `meshrouter feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `meshrouter feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "meshrouter feedback cli";

/** Listed `meshrouter` command paths a report may name. */
const MESH_CLI_COMMANDS: ReadonlyArray<string> = [
  "meshrouter",
  "meshrouter help",
  "meshrouter serve",
  "meshrouter app",
  "meshrouter pair",
  "meshrouter auth",
  "meshrouter auth connect-device",
  "meshrouter auth connect-device approve",
  "meshrouter auth connect-device list",
  "meshrouter auth connect-device revoke",
  "meshrouter auth pairing",
  "meshrouter auth pairing create",
  "meshrouter auth pairing list",
  "meshrouter auth pairing revoke",
  "meshrouter auth session",
  "meshrouter auth session issue",
  "meshrouter auth session list",
  "meshrouter auth session revoke",
  "meshrouter environment",
  "meshrouter environment name",
  "meshrouter environment link",
  "meshrouter environment list",
  "meshrouter environment unlink",
  "meshrouter mcp",
  "meshrouter mcp url",
  "meshrouter browser",
  "meshrouter browser open",
  "meshrouter browser setup",
  "meshrouter project",
  "meshrouter project add",
  "meshrouter project remove",
  "meshrouter project rename",
  "meshrouter thread",
  "meshrouter thread list",
  "meshrouter thread start",
  "meshrouter thread send",
  "meshrouter thread show",
  "meshrouter thread configure",
  "meshrouter thread settle",
  "meshrouter thread unsettle",
  "meshrouter usage",
  "meshrouter usage limits",
  "meshrouter usage tokens",
  "meshrouter usage cost",
  "meshrouter feedback",
  "meshrouter feedback list",
  "meshrouter workflow",
  "meshrouter workflow start",
  "meshrouter workflow list",
  "meshrouter workflow show",
  "meshrouter workflow resume",
  "meshrouter workflow cancel",
  "meshrouter workflow signal",
  "meshrouter workflow withdraw",
  "meshrouter workflow questions",
  "meshrouter workflow hooks",
  "meshrouter workflow store",
  "meshrouter workflow store list",
  "meshrouter workflow store set",
  "meshrouter workflow store delete",
  "meshrouter up",
  "meshrouter status",
  "meshrouter service",
  "meshrouter service install",
  "meshrouter service restart",
  "meshrouter service uninstall",
  "meshrouter service status",
  "meshrouter service protect",
  "meshrouter update",
  "meshrouter install",
  "meshrouter uninstall",
  "meshrouter theme",
  "meshrouter theme set",
  "meshrouter theme clear",
  "meshrouter theme show",
  "meshrouter trace",
  "meshrouter trace summary",
  "meshrouter doctor",
  "meshrouter backup",
  "meshrouter restore",
  "meshrouter policy",
  "meshrouter policy show",
  "meshrouter policy check",
  "meshrouter policy templates",
  "meshrouter policy settings",
  "meshrouter policy sign",
  "meshrouter triage",
  "meshrouter connect",
  "meshrouter connect link",
  "meshrouter connect login",
  "meshrouter connect logout",
  "meshrouter connect publish",
  "meshrouter connect request",
  "meshrouter connect request status",
  "meshrouter connect request cancel",
  "meshrouter connect status",
  "meshrouter connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `meshrouter-direct` for MeshRouter tools it keeps out of Code Mode.
const MESH_PREFIX = new RegExp(
  `^(?:mcp[-_]{1,2})?${OWN_MCP_SERVER_PATTERN}(?:[-_]direct)?(?:_{1,2}|[.:/])`,
  "i",
);
const THREAD_SERVER = new RegExp(`^${OWN_MCP_SERVER_PATTERN}-`, "i");

/** The bare name of a registered MeshRouter tool however a provider prefixed it, else undefined. */
export const resolveMeshToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const bare = name.replace(MESH_PREFIX, "");
  const tool = resolveMeshMcpToolId(name) ?? bare;
  if (toolNames.includes(tool)) return tool;
  const other = otherToolName(bare);
  if (other !== undefined && toolNames.includes(other)) return other;
  // OpenCode 2 prefixes tools with `meshrouter-<thread>_`, underscores and all: the longest name wins.
  if (!THREAD_SERVER.test(name)) return undefined;
  return toolNames
    .filter((candidate) => {
      const before = otherToolName(candidate);
      return (
        name.endsWith(`_${candidate}`) || (before !== undefined && name.endsWith(`_${before}`))
      );
    })
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: a MeshRouter tool, a `meshrouter` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (MESH_CLI_COMMANDS.includes(subject)) return subject;
  return resolveMeshToolName(subject, toolNames) ?? "general";
};
