import { getProviderSignInEndWarning } from "@meshrouter/client-runtime/provider-status";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { useState } from "react";

export function useProviderSignInDismissal(provider: ServerProvider | null, environmentId: string) {
  const warning = getProviderSignInEndWarning(provider);
  const key =
    provider && warning
      ? [environmentId, provider.instanceId, warning.reason].join("\u0000")
      : null;
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  return {
    visible: key !== null && !dismissed.has(key),
    dismiss: () => {
      if (key !== null) setDismissed((previous) => new Set(previous).add(key));
    },
  };
}
