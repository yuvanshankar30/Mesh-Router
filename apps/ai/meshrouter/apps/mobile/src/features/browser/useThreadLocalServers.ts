import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DiscoveredLocalServer } from "@t3tools/contracts/preview";
import { Platform } from "react-native";

import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { previewEnvironment } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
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
  return {
    servers: threadLocalServers(query.data?.servers ?? [], threadId),
    tunnelOff: available && off,
    canOpenPort: available && !off,
  };
}
