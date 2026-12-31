import { AuthTerminalOperateScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { DiscoveredLocalServer } from "@meshrouter/contracts/preview";
import { useEffect } from "react";
import { Platform } from "react-native";

import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { previewEnvironment } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { allowLocalPort } from "./localServerAccess";
import { threadLocalServers } from "./localServers";

/**
 * The chat's local servers this device can open. Only iOS carries localhost to the computer, and
 * only for a session that may use its terminals; `tunnelOff` says the computer turned that off.
 * `canOpenPort` is whether any port there can be opened by number.
 */
export function useThreadLocalServers(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): {
  readonly servers: ReadonlyArray<DiscoveredLocalServer>;
  readonly tunnelOff: boolean;
  readonly canOpenPort: boolean;
} {
  const canOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const off = useEnvironmentPreviewTunnelOff(environmentId);
  const available = Platform.OS === "ios" && canOperate;
  const query = useEnvironmentQuery(
    available && !off ? previewEnvironment.discoveredServers({ environmentId, input: {} }) : null,
  );
  const servers = threadLocalServers(query.data?.servers ?? [], threadId);
  // A port that was listed for the person opens without asking the computer for the list again,
  // which a busy one answers too late.
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- keeps the port rule's allowed ports in step with what is listed here
  useEffect(() => {
    for (const { port } of servers) allowLocalPort(environmentId, port);
  }, [environmentId, servers]);
  return {
    servers,
    tunnelOff: available && off,
    canOpenPort: available && !off,
  };
}
