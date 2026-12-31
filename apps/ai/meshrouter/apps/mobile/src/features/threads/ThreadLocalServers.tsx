import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentPresentation } from "../../state/presentation";
import { allowLocalPort } from "../browser/localServerAccess";
import { parsePort } from "../browser/localServers";
import { useThreadLocalServers } from "../browser/useThreadLocalServers";
import { DetailRow, DetailSection } from "./ThreadDetailsRow";

/** The chat's running local servers, each opened on this device, and any other port by number. */
export function ThreadLocalServers(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpen: (url: string) => void;
}) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const { servers, tunnelOff, canOpenPort } = useThreadLocalServers(
    props.environmentId,
    props.threadId,
  );
  if (!tunnelOff && !canOpenPort) return null;
  const environmentLabel =
    presentation?.entry.target.label ??
    gt({ context: "stands in for an environment name in a sentence" })`the computer`;
  const askPort = () =>
    void Dialog.prompt({
      title: gt`Open a port`,
      initialValue: "",
      keyboardType: "number-pad",
      confirmText: gt({ context: "verb, opens a link" })`Open`,
      onConfirm: (text) => {
        const port = parsePort(text);
        if (port === null) return Dialog.alert(gt`Enter a port from 1 to 65535.`);
        // The person named it, so its pages may reach it.
        allowLocalPort(props.environmentId, port);
        props.onOpen(`http://localhost:${port}`);
      },
    });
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
          <DetailRow icon="plus" label={gt`Open a port`} onPress={askPort} />
          <Text textRole="footnote" className="px-4 pt-1 text-foreground-muted">
            {gt`Pages load as plain http. Camera, passkeys, service workers and other secure-page features don't work here yet.`}
          </Text>
        </>
      )}
    </DetailSection>
  );
}
