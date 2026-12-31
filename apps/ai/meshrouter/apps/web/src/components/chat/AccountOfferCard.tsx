import { scopeThreadRef } from "@meshrouter/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2AccountOffer } from "@meshrouter/contracts/orchestrationV2";
import { T, useGT } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";

import { newMessageId } from "~/lib/utils";
import { useThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { Button } from "../ui/button";

/** A helper that was not started because its account is full: one tap picks another account. */
export function AccountOfferCard({
  environmentId,
  threadId,
  offer,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly offer: OrchestrationV2AccountOffer;
}) {
  const gt = useGT();
  const shell = useThreadShell(scopeThreadRef(environmentId, threadId));
  const startTurn = useAtomCommand(threadEnvironment.startTurn);
  const [chosen, setChosen] = useState<string | null>(null);

  const choose = async ({ instanceId }: OrchestrationV2AccountOffer["others"][number]) => {
    if (shell === null) return;
    setChosen(instanceId);
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          // No account name: linked computers read the chat, and a name is often an email.
          text: gt`Use account ${{ instanceId }} for the task "${{ task: offer.task }}" (request ${{ requestId: offer.requestId }}).`,
          attachments: [],
        },
        runtimeMode: shell.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        dispatchMode: "queue",
      },
    });
    if (result._tag === "Failure") setChosen(null);
  };

  return (
    <div
      data-v2-item-type="system_notice"
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-card p-4"
    >
      <div className="flex min-w-0 items-center gap-2">
        <GaugeIcon aria-hidden className="size-4 shrink-0 text-warning" />
        <p className="truncate text-sm font-medium text-foreground">
          {gt`${{ name: offer.full.name }} is full`}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        {offer.started === true ? (
          <T>The helper has started.</T>
        ) : (
          <T>A helper was not started. Use another account, or wait.</T>
        )}
      </p>
      <p className="truncate text-sm text-muted-foreground">{offer.task}</p>
      {chosen !== null || offer.started === true ? null : (
        <div className="flex flex-wrap gap-2">
          {offer.others.map((account) => (
            <Button
              key={account.instanceId}
              type="button"
              size="xs"
              disabled={shell === null}
              onClick={() => void choose(account)}
            >
              {gt`Use ${{ name: account.name }}`}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
