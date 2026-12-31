import { useAtomValue } from "@effect/atom-react";
import {
  threadConnectors,
  type ThreadConnector,
} from "@meshrouter/client-runtime/state/thread-panel";
import type { EnvironmentId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { getMessages, part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { McpServerIcon } from "../McpServerIcon";
import { InlineButton } from "../ui/button";
import { McpSessionSignIn } from "./McpSignInAction";
import { useMcpSignInDialog } from "./McpSignInDialog";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS } from "./threadDetailsPanelStyles";

/** The MCP servers this chat's agent loads; open, it lists them with the sign-ins they wait on. */
export function ThreadPanelConnectors({
  environmentId,
  threadId,
  projectId,
  providerInstanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | undefined;
  readonly projectId: ProjectId;
  readonly providerInstanceId: ProviderInstanceId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? [];
  const tools = useEnvironmentQuery(
    serverEnvironment.toolsList({
      environmentId,
      input: threadId === undefined ? { projectId } : { threadId },
    }),
    m,
  ).data;
  const shared = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    m,
  ).data;
  const hasProjectServers = tools?.mcpServers.some((server) => server.definedBy === "project");
  const project = useEnvironmentQuery(
    hasProjectServers
      ? serverEnvironment.mcpGatewayServers({ environmentId, input: { projectId } })
      : null,
    m,
  ).data;
  const canSignIn = useAtomValue(threadEnvironment.mcpSignInStart.permissionAtom(environmentId));
  const canSignInGateway = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const [expanded, setExpanded] = useState(false);
  if (settings === null) return null;
  const connectors = threadConnectors({
    settings,
    projectId,
    providerInstanceId,
    providers,
    tools,
    gateways: [
      ...(shared ? [{ projectId: undefined, value: shared }] : []),
      // An older server answers with the environment's servers, which `projectId` tells apart.
      ...(project?.projectId === projectId ? [{ projectId, value: project }] : []),
    ],
  });
  if (connectors.length === 0) return null;
  const attention = connectors.filter((connector) => connector.state !== "ready").length;
  const toggle = () => setExpanded(!expanded);
  return (
    <ThreadDetailsSection
      headingId="thread-details-connectors-heading"
      title={gt({ context: "MCP servers a chat can use" })`Connectors`}
      expanded={expanded}
      onToggle={toggle}
      actions={
        <ThreadDetailsControl part="headingAction" tabIndex={-1} onClick={toggle}>
          {attention > 0
            ? gt`${{ count: attention }} to reconnect`
            : gt`${plural(
                { count: connectors.length },
                {
                  one: part`${{ count: connectors.length }} server`,
                  other: part`${{ count: connectors.length }} servers`,
                },
              )}`}
        </ThreadDetailsControl>
      }
    >
      {expanded ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {connectors.map((connector) => (
            <li
              key={connector.name}
              className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}
            >
              <McpServerIcon icon={connector.icon} />
              <span className="min-w-0 flex-1 truncate">{connector.name}</span>
              <ConnectorState
                environmentId={environmentId}
                connector={connector}
                canSignIn={canSignIn}
                canSignInGateway={canSignInGateway}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </ThreadDetailsSection>
  );
}

function ConnectorState({
  environmentId,
  connector,
  canSignIn,
  canSignInGateway,
}: {
  readonly environmentId: EnvironmentId;
  readonly connector: ThreadConnector;
  readonly canSignIn: boolean;
  readonly canSignInGateway: boolean;
}) {
  if (connector.state === "ready") return null;
  if (connector.gateway !== null && canSignInGateway) {
    return (
      <GatewaySignIn
        environmentId={environmentId}
        server={connector.name}
        projectId={connector.gateway.projectId}
      />
    );
  }
  if (connector.signIn !== undefined && canSignIn) {
    return (
      <McpSessionSignIn
        environmentId={environmentId}
        target={connector.signIn}
        server={connector.name}
      />
    );
  }
  return (
    <span className="shrink-0 text-xs text-muted-foreground">
      {connector.state === "failed" ? (
        <T context="an MCP server that did not start">Did not start</T>
      ) : (
        <T context="an MCP server that needs a sign-in">Signed out</T>
      )}
    </span>
  );
}

function GatewaySignIn({
  environmentId,
  server,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly server: string;
  readonly projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const start = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, { reportFailure: false });
  const complete = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    reportFailure: false,
  });
  const input = { server, ...(projectId === undefined ? {} : { projectId }) };
  const { begin, dialog } = useMcpSignInDialog({
    server,
    start: async () => {
      const result = await start({ environmentId, input });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, await getMessages()) }
        : { ok: true, value: result.value.authorizationUrl };
    },
    complete: async (callbackUrl) => {
      const result = await complete({ environmentId, input: { ...input, callbackUrl } });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, await getMessages()) }
        : { ok: true, value: result.value };
    },
  });
  return (
    <>
      <InlineButton aria-label={gt`Sign in to ${{ server }}`} onClick={() => void begin()}>
        <T>Sign in</T>
      </InlineButton>
      {dialog}
    </>
  );
}
