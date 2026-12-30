import { T, useGT } from "gt-react-native";
import { Button } from "../../components/ui/Button";

import { AppText as Text } from "../../components/ui/AppText";
import { RequestCard } from "../../components/ui/RequestCard";

export function ThreadCreationFailedCard(props: {
  readonly reason: string;
  readonly onEditTask: () => void;
}) {
  const gt = useGT();
  return (
    <RequestCard
      icon="exclamationmark.triangle"
      tone="danger"
      title={gt`Could not start task`}
      actions={<Button label={gt`Edit task`} tone="primary" fullWidth onPress={props.onEditTask} />}
    >
      <Text className="font-sans text-sm leading-normal text-foreground-secondary">
        {props.reason}
      </Text>
      <Text className="font-sans text-xs leading-normal text-foreground-secondary">
        <T>Your prompt was kept in the project draft.</T>
      </Text>
    </RequestCard>
  );
}
