import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useThreadLocalServers } from "../browser/useThreadLocalServers";
import { DetailRow, DetailSection } from "./ThreadDetailsRow";

/** The chat's running local servers, each opened on this device. */
export function ThreadLocalServers(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpen: (url: string) => void;
}) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const { servers, tunnelOff } = useThreadLocalServers(props.environmentId, props.threadId);
  if (!tunnelOff && servers.length === 0) return null;
  const environmentLabel =
    presentation?.entry.target.label ??
    gt({ context: "stands in for an environment name in a sentence" })`the environment`;
  return (
    <DetailSection title={gt`Local servers`}>
      {tunnelOff ? (
        <DetailRow label={gt`${{ environment: environmentLabel }} doesn't share its localhost`} />
      ) : (
        <>
          {servers.map((server) => (
            <DetailRow
              key={server.port}
              icon="server.rack"
              label={`localhost:${server.port}`}
              detail={`${server.processName ?? gt`Local server`} · ${
                server.agent ? gt`Agent` : gt`Terminal`
              }`}
              onPress={() => props.onOpen(`http://localhost:${server.port}`)}
            />
          ))}
          <Text textRole="footnote" className="px-4 pt-1 text-foreground-muted">
            {gt`Pages load as plain http. Camera, passkeys, service workers and other secure-page features don't work here yet.`}
          </Text>
        </>
      )}
    </DetailSection>
  );
}
