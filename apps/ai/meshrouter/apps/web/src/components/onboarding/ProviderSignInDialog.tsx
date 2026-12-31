import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { useGT } from "gt-react";

import { ProviderWizardAuthenticationStep } from "../settings/ProviderWizardAuthenticationStep";
import { Dialog } from "../ui/dialog";
import { WizardHeader, WizardPopup } from "../ui/wizard";

/** Signs in, installing first if needed, one instance the Welcome page does not guide. */
export function ProviderSignInDialog({
  environmentId,
  environmentLabel,
  instanceId,
  name,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly name: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <WizardPopup>
        <WizardHeader title={gt`Sign in to ${{ provider: name }}`} />
        <ProviderWizardAuthenticationStep
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          instanceId={instanceId}
          onFinish={onClose}
        />
      </WizardPopup>
    </Dialog>
  );
}
