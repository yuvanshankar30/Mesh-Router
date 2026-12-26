import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { exhaustedUsageWindow, planUsageWindows } from "@t3tools/shared/usageLimits";

export type TaskAccountChoice =
  /** `reason` is stored with the task and shown to the person. */
  | { readonly instanceId: ProviderInstanceId; readonly reason: string }
  /** No account can be picked without the person; says why and what they can choose. */
  | { readonly ask: string };

function accountUsage(account: ServerProvider, model: string | undefined, now: number) {
  const limits = account.usageLimits;
  // A failed check keeps the last windows, and a full one stays full until it resets.
  const full = exhaustedUsageWindow(account, now, model ?? null);
  if (full !== undefined) {
    const until = full.resetsAt === undefined ? "" : ` until ${full.resetsAt}`;
    return { state: "full", text: `is full${until}` } as const;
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
 * Picks the account for a delegated task: the named one, else the chat's own unless it is full,
 * else one of the same provider that reports room, else the person decides. Unknown usage is not
 * room: such an account runs only as the chat's own or as the only one, never as a replacement.
 */
export function chooseTaskAccount(input: {
  /** The account the caller asked for. It is never replaced, even when full. */
  readonly named: ProviderInstanceId | undefined;
  /** The account the delegating chat runs on. */
  readonly own: ProviderInstanceId;
  /** Accounts of one provider that can run the task, in the person's order. */
  readonly accounts: ReadonlyArray<ServerProvider>;
  readonly model: string | undefined;
  readonly now: number;
}): TaskAccountChoice {
  const accounts = input.accounts.map((account) => ({
    instanceId: account.instanceId,
    name: account.displayName ?? account.instanceId,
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
  if (own !== undefined && own.usage.state !== "full") {
    return pick(own, `${own.name} is this chat's account. It ${own.usage.text}.`);
  }
  const withRoom = accounts.find(({ usage }) => usage.state === "room");
  if (withRoom !== undefined) {
    const why = own === undefined ? "" : `This chat's account, ${own.name}, ${own.usage.text}. `;
    return pick(withRoom, `${why}${withRoom.name} ${withRoom.usage.text}.`);
  }
  const [only] = accounts;
  if (accounts.length === 1 && only?.usage.state === "unknown") {
    return pick(only, `${only.name} is the only account that can run this. It ${only.usage.text}.`);
  }
  const listed = accounts
    .map(({ instanceId, name, usage }) => `${name} (${instanceId}) ${usage.text}`)
    .join("; ");
  return {
    ask: `Nothing was started: no account is known to have usage left. ${listed}. Ask the user which account to use or whether to wait, then pass their choice as target.providerInstanceId.`,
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
