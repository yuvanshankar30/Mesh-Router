import type { ServerProvider } from "@t3tools/contracts/server";

/**
 * Whether a computer's last known limits are worth reading again. A read starts programs on that
 * computer, so limits read lately are shown as they are.
 */
export function limitsAreOld(
  providers: ReadonlyArray<
    Pick<ServerProvider, "enabled"> & {
      readonly usageLimits?:
        | { readonly checkedAt: string; readonly windows: ReadonlyArray<unknown> }
        | undefined;
    }
  >,
  now: number,
  maxAgeMs: number,
  sources: ReadonlyArray<{
    readonly checkedAt: string;
    readonly accounts: ReadonlyArray<unknown>;
    readonly quotaAccounts?: ReadonlyArray<unknown> | undefined;
  }> = [],
): boolean {
  const read = [
    ...providers.flatMap((provider) =>
      provider.enabled && provider.usageLimits
        ? [
            {
              checkedAt: provider.usageLimits.checkedAt,
              shows: provider.usageLimits.windows.length > 0,
            },
          ]
        : [],
    ),
    ...sources.map((source) => ({
      checkedAt: source.checkedAt,
      shows: source.accounts.length > 0 || (source.quotaAccounts?.length ?? 0) > 0,
    })),
  ];
  if (read.length === 0) return true;
  // An account with no allowance to show keeps its first answer, so it ages nothing by itself.
  const shown = read.filter((entry) => entry.shows);
  const checkedAt =
    shown.length > 0
      ? Math.min(...shown.map((entry) => Date.parse(entry.checkedAt)))
      : Math.max(...read.map((entry) => Date.parse(entry.checkedAt)));
  return !(now - checkedAt < maxAgeMs);
}
