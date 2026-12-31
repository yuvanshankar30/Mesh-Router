import { useAtomValue } from "@effect/atom-react";
import { AuthTerminalOperateScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { piInstallCommand } from "@meshrouter/shared/vendorCliInstall";
import { useGT } from "gt-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { CommandBlock } from "../CommandBlock";
import {
  AgentInstallTerminal,
  type AgentTerminalSession,
} from "../onboarding/AgentInstallTerminal";
import { Button } from "../ui/button";

/** Pi's installer asks questions, so the person runs it: the command, and a terminal to run it in. */
export function PiInstallHint({
  environmentId,
  environmentLabel,
  instanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  /** The account to look at again once the command ends. Absent before it is added. */
  readonly instanceId?: ProviderInstanceId | undefined;
}) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    label: "Refresh provider status",
  });
  const [session, setSession] = useState<AgentTerminalSession | null>(null);
  const command = piInstallCommand(config?.environment.platform.os ?? "unknown");
  return (
    <div className="grid min-w-0 gap-2">
      <p role="status" className="text-xs text-warning-foreground">
        {gt`Pi isn't installed on ${{ computer: environmentLabel }}. Run this in a terminal there:`}
      </p>
      <CommandBlock command={command} />
      {canOperateTerminal && config && session === null ? (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setSession({
                environmentId,
                agent: "Pi",
                cwd: config.cwd,
                command,
                keybindings: config.keybindings,
              })
            }
          >
            {gt`Open terminal`}
          </Button>
        </div>
      ) : null}
      {session ? (
        <AgentInstallTerminal
          session={session}
          onCommandFinished={() =>
            void refreshProviders({
              environmentId,
              input: instanceId === undefined ? {} : { instanceId },
            })
          }
          onClose={() => setSession(null)}
        />
      ) : null}
    </div>
  );
}
