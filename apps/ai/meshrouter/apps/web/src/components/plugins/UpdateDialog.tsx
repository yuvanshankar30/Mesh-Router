import type { InstalledPlugin } from "@meshrouter/contracts/plugins";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { useEffect, useEffectEvent } from "react";

import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";
import { InstallDialog } from "./InstallDialog";
import type { PluginsPageProps } from "./pluginsSearch";
import type { usePluginChange } from "./usePluginChange";
import { usePluginLook } from "./usePluginLook";

/** The question before an update, for one plugin in one account or more. */
export function UpdateDialog({
  environmentId,
  environmentLabel,
  itemId,
  accounts,
  accountName,
  change,
  onSetup,
  onClose,
}: Pick<PluginsPageProps, "environmentId" | "environmentLabel"> & {
  readonly itemId: string;
  readonly accounts: ReadonlyArray<InstalledPlugin>;
  readonly accountName: (id: ProviderInstanceId) => string;
  readonly change: ReturnType<typeof usePluginChange>;
  readonly onSetup: (targetId: ProviderInstanceId, pluginId: string) => void;
  readonly onClose: () => void;
}) {
  const [first] = accounts;
  const detail = useEnvironmentQuery(
    pluginsEnvironment.detail({ environmentId, input: { id: itemId } }),
  );
  const look = usePluginLook({
    environmentId,
    itemId,
    detail: detail.data,
    detailPending: detail.isPending,
    detailError: detail.error,
    canManage: true,
    onReload: detail.refresh,
  });
  const before = useEnvironmentQuery(
    first === undefined
      ? null
      : pluginsEnvironment.inspect({
          environmentId,
          input: { id: itemId, installedOn: first.targetId },
        }),
  );
  const askAgain = useEffectEvent(() => {
    // Files at no fixed commit may be other ones than those read earlier.
    if (detail.data !== null && detail.data.commit === undefined && !look.pending) look.refresh();
    if (before.data !== null && !before.isPending) before.refresh();
  });
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- asks the computer once, on opening
  useEffect(() => askAgain(), []);
  return (
    <InstallDialog
      environmentLabel={environmentLabel}
      name={first?.name ?? itemId}
      detail={detail.data}
      look={look}
      accounts={[]}
      update={{
        accounts,
        accountName,
        before: before.data,
        reading: before.isPending,
      }}
      change={change}
      onSetup={onSetup}
      onClose={onClose}
    />
  );
}
