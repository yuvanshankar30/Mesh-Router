import { apiHarnessLabel } from "@t3tools/client-runtime/api-accounts";
import { providerInstanceInitials } from "@t3tools/client-runtime/state/provider-instance-display";
import { tightestUsageWindow } from "@t3tools/client-runtime/model-picker-accounts";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { T, msg, useGT, useMessages } from "gt-react";
import { PlusIcon, Settings2Icon } from "lucide-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Button } from "../ui/button";
import {
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
} from "../ui/menu";
import {
  OptionRowChevron,
  OptionRowText,
  PICKER_OPTION_ROW,
  PickerOptionMenu,
} from "./PickerOptionMenu";
import { cn } from "~/lib/utils";

export interface ModelPickerAccounts {
  selected: ProviderInstanceEntry;
  accounts: readonly ProviderInstanceEntry[];
  model: string | null;
  isSelectable: (entry: ProviderInstanceEntry) => boolean;
  accountReason: (entry: ProviderInstanceEntry) => string | null;
  onSelect: (entry: ProviderInstanceEntry) => void;
  onAdd?: (() => void) | undefined;
  /** Opens the manage dialog of an API account, or the sign-in of an agent account. */
  onManage?: ((entry: ProviderInstanceEntry) => void) | undefined;
}

export function ModelPickerAccountMenu(
  props: ModelPickerAccounts & {
    /** `row` heads a provider's models; `inline` sits inside one Favorites row. */
    variant: "row" | "inline";
    /** The short account name an inline control shows, so the model name keeps its room. */
    badgeText?: string | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const usage = (entry: ProviderInstanceEntry) => {
    // A key has no plan limits to read, so there is never a percentage.
    if (entry.apiProviderId !== undefined) {
      return { summary: null, detail: gt`Usage limits unknown` };
    }
    const limit = tightestUsageWindow(entry.snapshot, props.model, now);
    if (!limit) return { summary: null, detail: gt`No limit data` };
    const percent = usageLimitDisplayPercent(remainingPercent(limit), showUsed);
    return {
      summary: showUsed ? gt`${{ used: percent }}% used` : gt`${{ left: percent }}% left`,
      detail: [limit.label, formatResetsIn(limit, now, m)].filter(Boolean).join(" · "),
    };
  };
  const label = gt({ context: "which login of a provider to use" })`Account`;
  const name = props.selected.displayName;
  const current = usage(props.selected);
  // A signed-in account has no setup prompt, so this is the way back to its sign-in.
  const manage =
    props.selected.apiProviderId !== undefined ||
    props.selected.snapshot.setup?.canAuthenticate === true
      ? props.onManage
      : undefined;
  return (
    <PickerOptionMenu
      trigger={
        props.variant === "row" ? (
          <button
            type="button"
            className={cn(PICKER_OPTION_ROW, "data-popup-open:bg-foreground/[0.09]")}
          />
        ) : (
          <Button size="xs" variant="ghost-muted" aria-label={`${label}: ${name}`} />
        )
      }
      triggerContent={
        props.variant === "row" ? (
          <>
            <OptionRowText label={label} value={name} />
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {current.summary ?? current.detail}
            </span>
            <OptionRowChevron />
          </>
        ) : (
          <>
            <span>{props.badgeText ?? providerInstanceInitials(name)}</span>
            <OptionRowChevron />
          </>
        )
      }
      popupProps={{ "data-model-picker-account-menu": true }}
    >
      <MenuRadioGroup
        aria-label={label}
        value={props.selected.instanceId}
        onValueChange={(id: string) => {
          const entry = props.accounts.find((account) => account.instanceId === id);
          if (entry && props.isSelectable(entry)) props.onSelect(entry);
        }}
      >
        {props.accounts.map((entry) => {
          // An account waiting for its sign-in can be picked to sign in, so it keeps its name.
          const signedOut =
            entry.snapshot.auth.status === "unauthenticated" && props.isSelectable(entry);
          const reason = signedOut ? null : props.accountReason(entry);
          const { summary, detail } = signedOut
            ? { summary: null, detail: m(msg("Not signed in")) }
            : usage(entry);
          return (
            <MenuRadioItem
              key={entry.instanceId}
              value={entry.instanceId}
              disabled={!props.isSelectable(entry)}
              closeOnClick
            >
              <span className="flex items-center gap-3">
                {entry.apiProviderId === undefined ? null : (
                  <ProviderInstanceIcon
                    driverKind={entry.driverKind}
                    displayName={entry.displayName}
                    apiProviderId={entry.apiProviderId}
                    iconClassName="size-4"
                  />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className={reason ? "line-clamp-3" : "truncate"}>
                    {reason ?? entry.displayName}
                  </span>
                  {reason ? null : (
                    <span
                      dir="auto"
                      className="text-xs whitespace-normal break-words text-muted-foreground"
                    >
                      {entry.apiProviderId === undefined
                        ? detail
                        : `${apiHarnessLabel(entry.driverKind, m)} · ${detail}`}
                    </span>
                  )}
                </span>
                {summary && !reason ? (
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {summary}
                  </span>
                ) : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          );
        })}
      </MenuRadioGroup>
      {props.onAdd || manage ? <MenuSeparator /> : null}
      {manage ? (
        <MenuItem onClick={() => manage(props.selected)}>
          <Settings2Icon aria-hidden />
          <T>Manage account</T>
        </MenuItem>
      ) : null}
      {props.onAdd ? (
        <MenuItem onClick={props.onAdd}>
          <PlusIcon aria-hidden />
          <T>Add account</T>
        </MenuItem>
      ) : null}
    </PickerOptionMenu>
  );
}
