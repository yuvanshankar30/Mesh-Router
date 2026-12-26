import { providerInstanceInitials } from "@t3tools/client-runtime/state/provider-instance-display";
import { tightestUsageWindow } from "@t3tools/client-runtime/model-picker-accounts";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import type { ProviderInstanceEntry } from "../../providerInstances";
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
          const reason = props.accountReason(entry);
          const { summary, detail } = usage(entry);
          return (
            <MenuRadioItem
              key={entry.instanceId}
              value={entry.instanceId}
              disabled={!props.isSelectable(entry)}
              closeOnClick
            >
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className={reason ? "line-clamp-3" : "truncate"}>
                    {reason ?? entry.displayName}
                  </span>
                  {reason ? null : (
                    <span
                      dir="auto"
                      className="text-xs whitespace-normal break-words text-muted-foreground"
                    >
                      {detail}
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
      {props.onAdd ? (
        <>
          <MenuSeparator />
          <MenuItem onClick={props.onAdd}>
            <PlusIcon aria-hidden />
            <T>Add account</T>
          </MenuItem>
        </>
      ) : null}
    </PickerOptionMenu>
  );
}
