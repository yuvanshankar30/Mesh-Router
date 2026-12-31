import { apiProgramName } from "@meshrouter/client-runtime/api-accounts";
import type { ApiHarness } from "@meshrouter/contracts/apiProvider";
import type { ApiProviderDefinition } from "@meshrouter/shared/apiProviders";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { Radio, RadioGroup } from "../ui/radio-group";

/** Which program runs an API account, on the add form and on the account's own page. */
export function ApiHarnessChoice({
  provider,
  harnesses,
  value,
  environmentLabel,
  runsOnPi,
  onChange,
  children,
}: {
  readonly provider: ApiProviderDefinition;
  /** The programs to offer, from `apiAccountHarnesses`. */
  readonly harnesses: ReadonlyArray<ApiHarness>;
  readonly value: ApiHarness;
  readonly environmentLabel: string;
  /** False when the computer's server is too old to run an account on Pi. */
  readonly runsOnPi: boolean;
  readonly onChange: (value: ApiHarness) => void;
  /** What follows from the choice, under it. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const title = gt`Run it with`;
  return (
    <div className="grid gap-1.5">
      <span className="text-sm font-medium text-foreground">{title}</span>
      {harnesses.length > 1 ? (
        <RadioGroup
          aria-label={title}
          value={value}
          onValueChange={(next) => {
            const chosen = harnesses.find((harness) => harness === next);
            if (chosen) onChange(chosen);
          }}
          className="grid grid-cols-1 min-[24rem]:grid-cols-3"
        >
          {harnesses.map((harness) => (
            <label
              key={harness}
              className="flex cursor-pointer items-center gap-3 rounded-xl border border-border/60 bg-card/40 p-3 text-sm font-medium text-foreground has-data-checked:border-primary has-data-checked:bg-primary/8"
            >
              <Radio value={harness} />
              <span className="grid min-w-0">
                {apiProgramName(harness)}
                {harness === "pi" && provider.suggestedHarness === "pi" ? (
                  <span className="text-xs font-normal text-muted-foreground">{gt`Suggested`}</span>
                ) : null}
              </span>
            </label>
          ))}
        </RadioGroup>
      ) : (
        <p className="text-sm text-foreground">{apiProgramName(value)}</p>
      )}
      {(["claudeAgent", "codex"] as const)
        .filter((program) => provider[program] === null)
        .map((program) => (
          <p key={program} className="text-xs text-muted-foreground">
            {gt`${{ program: apiProgramName(program) }} can't use this provider.`}
          </p>
        ))}
      {runsOnPi ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`Update MeshRouter on ${{ computer: environmentLabel }} to run this account on Pi.`}
        </p>
      )}
      {value === "pi" ? (
        <p className="text-xs text-muted-foreground">
          {gt`Pi has no Plan mode, and runs commands without a sandbox.`}
        </p>
      ) : null}
      {children}
    </div>
  );
}
