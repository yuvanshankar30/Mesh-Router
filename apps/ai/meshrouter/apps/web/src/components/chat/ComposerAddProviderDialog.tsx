import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useEnvironmentLabel } from "../../state/environments";
import type { ApiAccountSaveAttempt } from "../settings/ApiAccountForm";
import { AddProviderInstanceDialog } from "../settings/AddProviderInstanceDialog";
import { ManageApiAccountDialog } from "../settings/ManageApiAccountDialog";

/** The dialogs the model picker opens, adding or managing an account. Loaded only when opened. */
export function ComposerAddProviderDialog(props: {
  environmentId: EnvironmentId;
  manageInstanceId?: ProviderInstanceId | undefined;
  onApiAccountSaveAttempt: ApiAccountSaveAttempt;
  onApiAccountAdded: (instanceId: ProviderInstanceId, name: string) => void;
  onApiKeySaved?: ((instanceId: ProviderInstanceId) => void) | undefined;
  onClose: () => void;
}) {
  const environmentLabel = useEnvironmentLabel(props.environmentId) ?? "";
  if (props.manageInstanceId !== undefined) {
    return (
      <ManageApiAccountDialog
        environmentId={props.environmentId}
        environmentLabel={environmentLabel}
        instanceId={props.manageInstanceId}
        onClose={props.onClose}
        onKeySaved={props.onApiKeySaved}
      />
    );
  }
  return (
    <AddProviderInstanceDialog
      open
      environmentId={props.environmentId}
      environmentLabel={environmentLabel}
      onApiAccountSaveAttempt={props.onApiAccountSaveAttempt}
      onApiAccountAdded={props.onApiAccountAdded}
      onApiKeySaved={props.onApiKeySaved}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    />
  );
}
