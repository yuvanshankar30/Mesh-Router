import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { RuntimeMode } from "@meshrouter/contracts/providerPolicy";
import { useAtomValue } from "@effect/atom-react";
import { use } from "react";
import { T, useGT, useMessages } from "gt-react";

import { shortcutLabelForCommand } from "../keybindings";
import { useManagedPolicy } from "../state/managedPolicy";
import {
  RuntimeModeLimitsTargetContext,
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../state/runtimeModeLimits";
import { primaryServerKeybindingsAtom } from "../state/server";
import { HiddenThreadContext } from "./chat/backgroundThread";
import { ComposerControl } from "./chat/ComposerControl";
import { ComposerPermissionsSection } from "./chat/ComposerFooterControls";
import { useComposerMenuProps } from "./chat/composerEventScope";
import { useComposerMenuState } from "./chat/useComposerMenuState";
import {
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
  runtimeModeConfig,
} from "./chat/runtimeModeConfig";
import { ThreadDetailsControl } from "./chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./chat/threadDetailsPanelStyles";
import { ComposerContextLabel } from "./ComposerContextLabel";
import { Menu, MenuPopup, MenuTrigger } from "./ui/menu";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function ComposerContextPermissions(props: {
  environmentId: EnvironmentId | null;
  runtimeMode: RuntimeMode;
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined;
  /** The one provider this draft sends to and its folder; undefined for a multi-model send. */
  instanceId: ProviderInstanceId | undefined;
  cwd: string | null;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  displayMode?: "toolbar" | "panel";
}) {
  const isPanel = props.displayMode === "panel";
  const gt = useGT();
  const messages = useMessages();
  const shortcutLabel = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "composer.mode",
  );
  const { mode, modes } = resolveCompatibleRuntimeMode(
    props.runtimeMode,
    props.supportedRuntimeModes,
  );
  const limitsFor = runtimeModeLimitsTarget(props.environmentId, props.instanceId, props.cwd);
  const options = resolveRuntimeModeOptions(
    modes,
    useManagedPolicy(props.environmentId),
    messages,
    useProviderRuntimeModeLimits(limitsFor),
  );
  const composerMenuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(use(HiddenThreadContext));
  const { icon: Icon } = runtimeModeConfig[mode];
  const label = messages(runtimeModeConfig[mode].label);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              isPanel ? (
                <ThreadDetailsControl part="select" aria-label={gt`Permissions: ${{ label }}`} />
              ) : (
                <ComposerControl
                  size="xs"
                  className="ms-auto min-w-0 shrink-0"
                  aria-label={gt`Permissions: ${{ label }}`}
                  data-composer-context-control
                />
              )
            }
          />
        }
        label={
          <>
            <T>Permissions</T>
            {shortcutLabel ? ` · ${shortcutLabel}` : null}
          </>
        }
      >
        <Icon aria-hidden="true" className={isPanel ? THREAD_DETAILS_PANEL_ICON_CLASS : "size-3"} />
        <ComposerContextLabel displayMode={props.displayMode ?? "toolbar"}>
          {label}
        </ComposerContextLabel>
      </SharedTooltipTrigger>
      <MenuPopup
        side={isPanel ? "bottom" : "top"}
        align={isPanel ? "start" : "end"}
        {...(isPanel ? {} : composerMenuProps)}
      >
        <RuntimeModeLimitsTargetContext value={limitsFor}>
          <ComposerPermissionsSection
            runtimeMode={mode}
            runtimeModeOptions={options}
            onRuntimeModeChange={props.onRuntimeModeChange}
          />
        </RuntimeModeLimitsTargetContext>
      </MenuPopup>
    </Menu>
  );
}
