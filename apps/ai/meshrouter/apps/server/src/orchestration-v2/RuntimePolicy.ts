import { ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { managedRuntimeModeCeilingMessage } from "@meshrouter/contracts/managedPolicy";
import { ModelSelection } from "@meshrouter/contracts/modelSelection";
import { OrchestrationV2AppThread } from "@meshrouter/contracts/orchestrationV2";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { isRuntimeModeAbove, RuntimeMode } from "@meshrouter/contracts/providerPolicy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { BUILT_IN_SESSION_TYPE_INSTRUCTIONS } from "@meshrouter/provider-core/server/sessionTypes";
import { getModelSelectionStringOptionValue } from "@meshrouter/shared/model";
import * as ProviderAdapter from "@meshrouter/provider-core/server/ProviderAdapter";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { resolveSessionType, type SessionTypeInstructions } from "../sessionTypes.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as ProjectStore from "./ProjectStore.ts";

export class RuntimePolicyResolveError extends Schema.TaggedError<RuntimePolicyResolveError>()(
  "RuntimePolicyResolveError",
  {
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to resolve runtime policy for provider instance ${this.providerInstanceId} in project ${this.projectId}.`;
  }
}

/**
 * A turn would start in a mode above the policy's ceiling. The orchestrator refuses those when
 * they are dispatched; this catches the ones it never saw, such as a run resumed after a restart
 * on a thread whose mode predates the policy.
 */
export class RuntimePolicyAboveCeilingError extends Schema.TaggedError<RuntimePolicyAboveCeilingError>()(
  "RuntimePolicyAboveCeilingError",
  {
    threadId: ThreadId,
    runtimeMode: RuntimeMode,
    maxRuntimeMode: RuntimeMode,
    organization: Schema.String,
  },
) {
  override get message(): string {
    return `${managedRuntimeModeCeilingMessage(this.organization, this.maxRuntimeMode)} Switch this thread's mode to continue.`;
  }
}

export const isRuntimePolicyAboveCeilingError = Schema.is(RuntimePolicyAboveCeilingError);

export const RuntimePolicyV2Error = Schema.Union([
  RuntimePolicyResolveError,
  RuntimePolicyAboveCeilingError,
]);
export type RuntimePolicyV2Error = typeof RuntimePolicyV2Error.Type;

export const RuntimePolicyV2Override = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  approvalPolicy: Schema.optional(Schema.Unknown),
  sandboxPolicy: Schema.optional(Schema.Unknown),
  reasoningEffort: Schema.optional(Schema.String),
});
export type RuntimePolicyV2Override = typeof RuntimePolicyV2Override.Type;

export interface RuntimePolicyV2Shape {
  readonly resolve: (input: {
    readonly thread: OrchestrationV2AppThread;
    readonly modelSelection: ModelSelection;
    readonly includeWorkspace?: boolean;
  }) => Effect.Effect<ProviderAdapter.ProviderAdapterRuntimePolicy, RuntimePolicyV2Error>;
}

export class RuntimePolicyV2 extends Context.Service<RuntimePolicyV2, RuntimePolicyV2Shape>()(
  "meshrouter/orchestration-v2/RuntimePolicy/RuntimePolicyV2",
) {}

export function providerRuntimeMode(
  runtimeMode: RuntimeMode,
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined,
): RuntimeMode {
  return supportedRuntimeModes === undefined ||
    supportedRuntimeModes.length === 0 ||
    supportedRuntimeModes.includes(runtimeMode)
    ? runtimeMode
    : "approval-required";
}

/** Tells a conversation that once had a session type that it has none now. */
const NO_SESSION_TYPE: SessionTypeInstructions = { name: "Normal", instructions: "" };

/** The Plan type as instructions. A helper held to Plan by its parent keeps its own type too. */
const writePlan = (own: SessionTypeInstructions | undefined): SessionTypeInstructions => {
  const plan = BUILT_IN_SESSION_TYPE_INSTRUCTIONS.plan;
  return own === undefined || own.instructions === ""
    ? { name: "Plan", instructions: plan }
    : { name: `Plan, ${own.name}`, instructions: `${plan.trim()}\n\n${own.instructions}` };
};

/** OpenCode 1.x plans with its `plan` agent, unless the user picked another or turned it off. */
const runsPlanAsAgent = (
  { driver, models }: Pick<ServerProvider, "driver" | "models">,
  modelSelection: ModelSelection,
) => {
  if (driver !== "opencode") return false;
  const agents = models
    .find((model) => model.slug === modelSelection.model)
    ?.capabilities?.optionDescriptors?.flatMap((option) =>
      option.id === "agent" && option.type === "select" ? option.options : [],
    );
  // Clients store the default agent beside any other option the user changes.
  const agent = getModelSelectionStringOptionValue(modelSelection, "agent");
  return (
    agents?.some(({ id }) => id === "plan") === true &&
    (agent === undefined || agents.some(({ id, isDefault }) => id === agent && isDefault === true))
  );
};

const refuseAboveCeiling = (
  managedPolicy: ServerSettings.ServerSettingsService["Service"]["managedPolicy"],
  thread: OrchestrationV2AppThread,
) => {
  const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
  return managedPolicy !== undefined &&
    maxRuntimeMode !== undefined &&
    isRuntimeModeAbove(thread.runtimeMode, maxRuntimeMode)
    ? Effect.fail(
        new RuntimePolicyAboveCeilingError({
          threadId: thread.id,
          runtimeMode: thread.runtimeMode,
          maxRuntimeMode,
          organization: managedPolicy.organization,
        }),
      )
    : Effect.void;
};

/** Lays the policy's ceiling over another runtime policy, as `layerFromProjectStore` does. */
export const layerEnforcingCeiling: Layer.Layer<
  RuntimePolicyV2,
  never,
  RuntimePolicyV2 | ServerSettings.ServerSettingsService
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicyV2;
    const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
    return RuntimePolicyV2.of({
      resolve: Effect.fn("RuntimePolicyV2.resolveWithinCeiling")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        return yield* base.resolve(input);
      }),
    });
  }),
);

export const layerFromProjectStore: Layer.Layer<
  RuntimePolicyV2,
  never,
  | ProjectStore.ProjectStoreV2
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ServerSettings.ServerSettingsService
  | WorkspaceFolders.WorkspaceFolders
  | AgentSourceControlEnvironment.AgentSourceControlEnvironment
  | ServerConfig.ServerConfig
  | FileSystem.FileSystem
  | Path.Path
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    const agentEnvironment = yield* AgentSourceControlEnvironment.AgentSourceControlEnvironment;
    const workspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
    const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const fileContext = yield* Effect.context<
      ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
    >();
    // The same ceiling the orchestrator enforces, fixed for the server's life.
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const { managedPolicy } = serverSettings;
    const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
    return RuntimePolicyV2.of({
      resolve: Effect.fn("RuntimePolicyV2.resolve")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        const instance = yield* providerInstances.getInstance(input.modelSelection.instanceId);
        const snapshot = instance === undefined ? undefined : yield* instance.snapshot.getSnapshot;
        const supportedRuntimeModes = snapshot?.supportedRuntimeModes;
        const sessionTypeId = input.thread.sessionType;
        const plans = input.thread.interactionMode === "plan" || sessionTypeId === "plan";
        // Without a plan mode of its own a provider gets the Plan type as instructions instead,
        // whatever put the thread in Plan: Pi and Muse Code refuse the mode.
        const writtenPlan = plans && snapshot?.showInteractionModeToggle === false;
        const passesPlan = !writtenPlan || runsPlanAsAgent(snapshot, input.modelSelection);
        const cwd =
          input.thread.worktreePath ??
          (yield* projects.get(input.thread.projectId).pipe(
            Effect.mapError(
              (cause) =>
                new RuntimePolicyResolveError({
                  projectId: input.thread.projectId,
                  providerInstanceId: input.modelSelection.instanceId,
                  cause,
                }),
            ),
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new RuntimePolicyResolveError({
                      projectId: input.thread.projectId,
                      providerInstanceId: input.modelSelection.instanceId,
                      cause: "Project not found.",
                    }),
                  ),
                onSome: (project) => Effect.succeed(project.workspaceRoot),
              }),
            ),
          ));
        const policy = {
          runtimeMode: providerRuntimeMode(input.thread.runtimeMode, supportedRuntimeModes),
          interactionMode: passesPlan ? input.thread.interactionMode : "default",
          cwd,
          ...(maxRuntimeMode === undefined ? {} : { maxRuntimeMode }),
        };
        if (input.includeWorkspace === false)
          return ProviderAdapter.ProviderAdapterRuntimePolicy.make(policy);
        // The turn can still run in its own cwd, as a single-folder thread does.
        const readWorkspace = workspaceFolders
          .forThread({
            projectId: input.thread.projectId,
            worktreePath: input.thread.worktreePath,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not resolve the thread's tracked folders.", cause).pipe(
                Effect.as(undefined),
              ),
            ),
          );
        // A GitHub token set on the provider instance itself names who that agent is.
        const readEnvironment = serverSettings.getSettings.pipe(
          Effect.map((settings) =>
            (settings.providerInstances[input.modelSelection.instanceId]?.environment ?? []).some(
              (variable) => variable.name === "GH_TOKEN" || variable.name === "GITHUB_TOKEN",
            ),
          ),
          Effect.orElseSucceed(() => false),
          Effect.flatMap((instanceSetsToken) =>
            instanceSetsToken ? Effect.succeed({}) : agentEnvironment.forCheckout(cwd),
          ),
        );
        // Undefined for a thread that never had a session type, which keeps its instructions as is.
        const readOwnType =
          sessionTypeId === undefined
            ? Effect.undefined
            : sessionTypeId === null
              ? Effect.succeed(NO_SESSION_TYPE)
              : sessionTypeId === "plan"
                ? Effect.succeed({ ...NO_SESSION_TYPE, name: "Plan" })
                : projects.get(input.thread.projectId).pipe(
                    Effect.map((project) =>
                      Option.getOrNull(Option.map(project, ({ workspaceRoot }) => workspaceRoot)),
                    ),
                    Effect.orElseSucceed(() => null),
                    Effect.flatMap((projectRoot) => resolveSessionType(sessionTypeId, projectRoot)),
                    Effect.provide(fileContext),
                    Effect.tap((type) =>
                      type === undefined
                        ? Effect.logWarning("The thread's session type file is missing.", {
                            sessionTypeId,
                          })
                        : Effect.void,
                    ),
                    Effect.map((type) => type ?? NO_SESSION_TYPE),
                  );
        const readSessionType = writtenPlan ? Effect.map(readOwnType, writePlan) : readOwnType;
        const [workspace, environment, sessionType] = yield* Effect.all(
          [readWorkspace, readEnvironment, readSessionType],
          { concurrency: 3 },
        );
        return ProviderAdapter.ProviderAdapterRuntimePolicy.make({
          ...policy,
          ...(workspace === undefined || workspace.folders.length === 0 ? {} : { workspace }),
          ...(Object.keys(environment).length === 0 ? {} : { environment }),
          ...(sessionType === undefined ? {} : { sessionType }),
        });
      }),
    });
  }),
);

export function layerWithOverride(
  override: RuntimePolicyV2Override,
): Layer.Layer<RuntimePolicyV2, never, RuntimePolicyV2> {
  return Layer.effect(
    RuntimePolicyV2,
    Effect.gen(function* () {
      const base = yield* RuntimePolicyV2;
      return {
        resolve: (input) =>
          base.resolve(input).pipe(
            Effect.map((policy) =>
              ProviderAdapter.ProviderAdapterRuntimePolicy.make({
                ...policy,
                ...(override.cwd === undefined ? {} : { cwd: override.cwd }),
                ...(override.approvalPolicy === undefined
                  ? {}
                  : { approvalPolicy: override.approvalPolicy }),
                ...(override.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: override.sandboxPolicy }),
                ...(override.reasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: override.reasoningEffort }),
              }),
            ),
          ),
      } satisfies RuntimePolicyV2Shape;
    }),
  );
}
