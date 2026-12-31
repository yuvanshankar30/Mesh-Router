import type {
  OrchestrationV2AccountOffer,
  OrchestrationV2Run,
} from "@meshrouter/contracts/orchestrationV2";
import type {
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@meshrouter/contracts/model";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { billsPerUse } from "@meshrouter/shared/apiProviders";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@meshrouter/shared/orchestrationV2ThreadError";
import { exhaustedUsageWindow, planUsageWindows } from "@meshrouter/shared/usageLimits";
import * as DateTime from "effect/DateTime";

export type TaskAccountChoice =
  /** `reason` is stored with the task and shown to the person. */
  | { readonly instanceId: ProviderInstanceId; readonly reason: string }
  /** No account can be picked without the person; says why and what they can choose. */
  | { readonly ask: string; readonly offer?: Pick<OrchestrationV2AccountOffer, "full" | "others"> };

function accountUsage(account: ServerProvider, model: string | undefined, now: number) {
  const limits = account.usageLimits;
  // A failed check keeps the last windows, and a full one stays full until it resets.
  const full = exhaustedUsageWindow(account, now, model ?? null);
  if (full !== undefined) {
    const until = full.resetsAt === undefined ? "" : ` until ${full.resetsAt}`;
    return { state: "full", text: `is full${until}` } as const;
  }
  // A full window the provider still serves is paid overage.
  if (
    limits !== undefined &&
    exhaustedUsageWindow(
      {
        ...account,
        usageLimits: {
          ...limits,
          windows: limits.windows.map(({ overageAllowed: _, ...window }) => window),
        },
      },
      now,
      model ?? null,
    ) !== undefined
  ) {
    return { state: "extra", text: "is past its plan, so more use is billed" } as const;
  }
  const reported =
    limits !== undefined &&
    limits.needsUsageAccess !== true &&
    limits.unavailable === undefined &&
    planUsageWindows(account.driver, limits.windows).length > 0;
  return reported
    ? ({ state: "room", text: "has usage left" } as const)
    : ({ state: "unknown", text: "has unknown usage" } as const);
}

/**
 * True when more work on the account costs money beyond a plan. Such an account is never picked
 * for the person, except for a handover they allowed to it by name after being told so.
 */
export const costsExtra = (account: ServerProvider, model: string | undefined, now: number) =>
  billsPerUse(account) || accountUsage(account, model, now).state === "extra";

/** How long a limit counts when nothing says it is over, as in `getLimitRecoveryCandidates`. */
const OPEN_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Accounts a chat must not be handed back to after a limit there. A paid one stays out until it has
 * worked in the chat again: it reports no usage. A plan one is out until its reset, or with none
 * known for a week counted back from the limit that stopped the chat, so waiting starts no new round.
 */
export function accountsLimitedInChat(input: {
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turnItems: Parameters<typeof latestRootProviderFailure>[1];
  readonly accounts: ReadonlyArray<ServerProvider>;
  readonly now: number;
}): ReadonlySet<ProviderInstanceId> {
  const limited = new Set<ProviderInstanceId>();
  const last = latestExecutedRun(input.runs);
  const stoppedMs =
    last !== null && latestRootProviderFailure(last, input.turnItems)?.class === "usage_limit"
      ? DateTime.toEpochMillis(last.completedAt ?? last.requestedAt)
      : input.now;
  for (const instanceId of new Set(input.runs.map((run) => run.providerInstanceId))) {
    const run = latestExecutedRun(
      input.runs.filter((run) => run.providerInstanceId === instanceId),
    );
    const failure = latestRootProviderFailure(run, input.turnItems);
    if (run === null || failure?.class !== "usage_limit") continue;
    const resetMs = failure.resetAt == null ? Number.NaN : Date.parse(failure.resetAt);
    const account = input.accounts.find((candidate) => candidate.instanceId === instanceId);
    const paid = account !== undefined && costsExtra(account, run.modelSelection.model, input.now);
    const endedMs = DateTime.toEpochMillis(run.completedAt ?? run.requestedAt);
    if (
      paid ||
      resetMs > input.now ||
      (Number.isNaN(resetMs) && endedMs > stoppedMs - OPEN_LIMIT_MS)
    ) {
      limited.add(instanceId);
    }
  }
  return limited;
}

export function chooseHandoverAccount(input: {
  readonly source: ProviderInstanceId;
  readonly model: string;
  readonly allowed: ReadonlyArray<ProviderInstanceId>;
  /** The allowed accounts the person was told cost extra when they allowed them. */
  readonly allowedPaid: ReadonlyArray<ProviderInstanceId>;
  readonly accounts: ReadonlyArray<ServerProvider>;
  readonly limited: ReadonlySet<ProviderInstanceId>;
  readonly now: number;
}) {
  const usable = input.allowed.flatMap((instanceId) => {
    if (instanceId === input.source || input.limited.has(instanceId)) return [];
    const account = input.accounts.find((candidate) => candidate.instanceId === instanceId);
    if (
      account === undefined ||
      !account.enabled ||
      !account.installed ||
      account.availability === "unavailable" ||
      account.status === "error" ||
      account.status === "disabled" ||
      account.auth.status === "unauthenticated"
    )
      return [];
    const model =
      account.models.find(({ slug }) => slug === input.model)?.slug ?? account.models[0]?.slug;
    if (model === undefined) return [];
    const { state } = accountUsage(account, model, input.now);
    const paid = costsExtra(account, model, input.now);
    // Paid per use, an account has no plan windows to report, so only a full one is out.
    if (paid ? !input.allowedPaid.includes(instanceId) || state === "full" : state !== "room")
      return [];
    return [
      { paid, modelSelection: { instanceId, model }, label: account.displayName ?? instanceId },
    ];
  });
  const target = usable.find(({ paid }) => !paid) ?? usable[0];
  return target && { modelSelection: target.modelSelection, label: target.label };
}

/** The options of a chat, such as its effort, that `model` on another account has too. */
export function optionsKeptOn(
  account: ServerProvider,
  model: string,
  options: ReadonlyArray<ProviderOptionSelection>,
): ReadonlyArray<ProviderOptionSelection> {
  const descriptors = offeredOptionDescriptors(
    account,
    account.models.find(({ slug }) => slug === model)?.capabilities?.optionDescriptors ?? [],
  );
  return options.filter(({ id, value }) =>
    descriptors.some(
      (descriptor) =>
        descriptor.id === id &&
        (descriptor.type === "select"
          ? descriptor.options.some((option) => option.id === value)
          : typeof value === "boolean"),
    ),
  );
}

/** The accounts of one driver on a linked computer, as its capabilities report them. */
export interface LinkedAccount {
  readonly providerInstanceId: ProviderInstanceId;
  readonly costsExtra?: boolean | undefined;
}

/**
 * The account a task runs on over there when the caller named none: the preferred one, else the
 * first that says it costs nothing extra. An older computer says neither, so the caller names one.
 */
export const chooseLinkedAccount = (
  candidates: ReadonlyArray<LinkedAccount>,
  preferred: ProviderInstanceId,
): ProviderInstanceId | undefined => {
  const free = candidates.filter((candidate) => candidate.costsExtra === false);
  return (free.find(({ providerInstanceId }) => providerInstanceId === preferred) ?? free[0])
    ?.providerInstanceId;
};

/**
 * Picks the account for a delegated task: the named one, else the one it would run on unless that
 * is full. Another account takes over only when the person allowed it and it reports room: unknown
 * usage is not room. One that costs extra is used only when it was named or is the chat's own.
 */
export function chooseTaskAccount(input: {
  /** The account the caller asked for. It is never replaced, even when full. */
  readonly named: ProviderInstanceId | undefined;
  /** The account the delegating chat runs on. */
  readonly own: ProviderInstanceId;
  /** The account the task would run on if `own` is not among `accounts`. */
  readonly fallback: ProviderInstanceId;
  /** The setting that lets a task move to another account by itself. */
  readonly maySwitch: boolean;
  /** Accounts of one provider that can run the task, in the person's order. */
  readonly accounts: ReadonlyArray<ServerProvider>;
  readonly model: string | undefined;
  readonly now: number;
}): TaskAccountChoice {
  const accounts = input.accounts.map((account) => ({
    instanceId: account.instanceId,
    name: account.displayName ?? account.instanceId,
    costsExtra: costsExtra(account, input.model, input.now),
    usage: accountUsage(account, input.model, input.now),
  }));
  const pick = ({ instanceId }: (typeof accounts)[number], reason: string) => ({
    instanceId,
    reason,
  });

  const named = accounts.find(({ instanceId }) => instanceId === input.named);
  if (named !== undefined) {
    return pick(named, `${named.name} was named for this task. It ${named.usage.text}.`);
  }
  const own = accounts.find(({ instanceId }) => instanceId === input.own);
  const fallback = accounts.find(({ instanceId }) => instanceId === input.fallback);
  // With no account of the chat's own here, one that costs nothing extra stands in for it.
  const current =
    own ??
    (fallback?.costsExtra === false
      ? fallback
      : accounts.find((account) => !account.costsExtra && account.usage.state !== "full"));
  if (current !== undefined && current.usage.state !== "full") {
    const role = own === undefined ? "was picked for this provider" : "is this chat's account";
    return pick(current, `${current.name} ${role}. It ${current.usage.text}.`);
  }
  const spares = accounts.filter(
    (account) => !account.costsExtra && account.usage.state === "room",
  );
  const spare = spares[0];
  if (spare !== undefined && input.maySwitch) {
    const why = own === undefined ? "" : `This chat's account, ${own.name}, ${own.usage.text}. `;
    return pick(spare, `${why}${spare.name} ${spare.usage.text}.`);
  }
  if (spare !== undefined && current !== undefined) {
    const offered = ({ instanceId, name }: (typeof accounts)[number]) => ({ instanceId, name });
    return {
      offer: {
        full: offered(current),
        others: spares.map(offered),
      },
      ask: `Nothing was started: ${current.name} ${current.usage.text}. ${spare.name} has usage left, but moving a task to another account by itself is turned off. Ask the user, offering "Use ${spare.name}" and "Wait" as choices if you can. If they choose the account, pass target.providerInstanceId "${spare.instanceId}".`,
    };
  }
  const listed = accounts
    .map(
      ({ instanceId, name, usage, costsExtra }) =>
        `${name} (${instanceId}) ${usage.text}${costsExtra ? " and costs extra" : ""}`,
    )
    .join("; ");
  return {
    ask: `Nothing was started: no account can be picked without the person. ${listed}. Ask the user which account to use or whether to wait, then pass their choice as target.providerInstanceId.`,
  };
}

const ULTRACODE = "ultracode";

/** Ultracode is a Claude mode; other providers would drop it or fail the turn. */
export const offersUltracode = (provider: Pick<ServerProvider, "driver">) =>
  provider.driver === "claudeAgent";

/** True for the Ultracode toggle, and for the effort level it used to be. */
export const picksUltracode = ({ id, value }: ProviderOptionSelection) =>
  id === ULTRACODE ? value !== false : value === ULTRACODE;

/** The options an agent may set for a model, with Ultracode only where the account runs it. */
export function offeredOptionDescriptors(
  provider: Pick<ServerProvider, "driver">,
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): ReadonlyArray<ProviderOptionDescriptor> {
  if (offersUltracode(provider)) return descriptors;
  return descriptors
    .filter(({ id }) => id !== ULTRACODE)
    .map((descriptor) =>
      descriptor.type === "select"
        ? { ...descriptor, options: descriptor.options.filter(({ id }) => id !== ULTRACODE) }
        : descriptor,
    );
}
