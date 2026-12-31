import {
  CommandId,
  type EnvironmentId,
  MessageId,
  type ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2AccountOffer } from "@meshrouter/contracts/orchestrationV2";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { uuidv4 } from "../../lib/uuid";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";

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
  const [chosen, setChosen] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const choose = async ({ instanceId }: OrchestrationV2AccountOffer["others"][number]) => {
    setChosen(instanceId);
    setFailed(false);
    try {
      await enqueueThreadOutboxMessage({
        environmentId,
        threadId,
        messageId: MessageId.make(uuidv4()),
        commandId: CommandId.make(uuidv4()),
        // No account name: linked computers read the chat, and a name is often an email.
        text: gt`Use account ${{ instanceId }} for the task "${{ task: offer.task }}" (request ${{ requestId: offer.requestId }}).`,
        attachments: [],
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      });
    } catch {
      setChosen(null);
      setFailed(true);
    }
  };

  return (
    <View className="my-1 gap-2 rounded-[20px] border-continuous bg-grouped-card p-[16px]">
      <Text className="text-sm font-mesh-medium text-foreground">
        {gt`${{ name: offer.full.name }} is full`}
      </Text>
      <Text className="text-sm text-foreground-muted">
        {offer.started === true ? (
          <T>The helper has started.</T>
        ) : (
          <T>A helper was not started. Use another account, or wait.</T>
        )}
      </Text>
      <Text className="text-sm text-foreground-muted" numberOfLines={1}>
        {offer.task}
      </Text>
      {chosen !== null || offer.started === true ? null : (
        <View className="flex-row flex-wrap gap-2">
          {offer.others.map((account) => (
            <Button
              key={account.instanceId}
              label={gt`Use ${{ name: account.name }}`}
              size="compact"
              tone="secondary"
              onPress={() => void choose(account)}
            />
          ))}
        </View>
      )}
      {failed ? (
        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
          <T>Could not send your choice. Try again.</T>
        </Text>
      ) : null}
    </View>
  );
}
