import { API_PROVIDER_GROUPS, apiHarnessLabel } from "@meshrouter/client-runtime/api-accounts";
import type {
  ProviderInstanceConfigMap,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import { API_PROVIDERS, getApiProvider } from "@meshrouter/shared/apiProviders";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ApiProviderMark } from "./ApiAccountForm";

/** The saved API accounts, then every API provider to add, filtered by one search box. */
export function ApiProviderList({
  instances,
  onChoose,
  onManage,
}: {
  readonly instances: ProviderInstanceConfigMap;
  readonly onChoose: (providerId: string) => void;
  readonly onManage: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = API_PROVIDERS.filter((provider) =>
    `${provider.name} ${provider.id}`.toLowerCase().includes(needle),
  );
  const accounts = Object.entries(instances).flatMap(([instanceId, instance]) =>
    instance.apiProvider
      ? [{ instanceId: instanceId as ProviderInstanceId, instance, ref: instance.apiProvider }]
      : [],
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      {accounts.length > 0 ? (
        <section className="grid grid-cols-1 gap-2" aria-label={gt`Your API accounts`}>
          <h3 className="text-sm font-semibold text-foreground">{gt`Your API accounts`}</h3>
          <ul className="divide-y divide-border/50 rounded-lg border border-border/60">
            {accounts.map(({ instanceId, instance, ref }) => {
              const name = instance.displayName ?? getApiProvider(ref.id)?.name ?? ref.id;
              return (
                <li key={instanceId} className="flex items-center gap-3 px-3 py-2">
                  <ApiProviderMark
                    providerId={ref.id}
                    name={name}
                    harness={instance.driver}
                    accentColor={instance.accentColor}
                  />
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate text-sm text-foreground">
                      {name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[
                        apiHarnessLabel(instance.driver, m),
                        instance.enabled === false
                          ? gt({ context: "an account that is turned off" })`Off`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={gt`Manage ${{ name }}`}
                    onClick={() => onManage(instanceId)}
                  >
                    {gt({ context: "verb, opens an account's settings" })`Manage`}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <section className="grid grid-cols-1 gap-3" aria-label={gt`API providers`}>
        <h3 className="text-sm font-semibold text-foreground">{gt`API providers`}</h3>
        <Input
          size="sm"
          type="search"
          aria-label={gt`Search API providers`}
          placeholder={gt`Search API providers…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {API_PROVIDER_GROUPS.map((group) => {
          const providers = matches.filter((provider) => provider.group === group.id);
          if (providers.length === 0) return null;
          return (
            <div key={group.id} className="grid grid-cols-1 gap-1.5">
              <h4 className="text-xs font-medium text-muted-foreground">{m(group.label)}</h4>
              <ul className="grid grid-cols-1 gap-1 min-[24rem]:grid-cols-2 sm:grid-cols-3">
                {providers.map((provider) => (
                  <li key={provider.id} className="min-w-0">
                    <button
                      type="button"
                      className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg bg-card px-3 py-2 text-left text-sm font-medium text-foreground outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5"
                      onClick={() => onChoose(provider.id)}
                    >
                      <ApiProviderMark providerId={provider.id} name={provider.name} />
                      <span className="min-w-0 flex-1 wrap-break-word">{provider.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <p role="status" className="text-xs text-muted-foreground empty:hidden">
          {matches.length === 0 ? gt`No providers match.` : null}
        </p>
      </section>
    </div>
  );
}
