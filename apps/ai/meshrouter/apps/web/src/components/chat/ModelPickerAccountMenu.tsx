import { apiHarnessLabel } from "@meshrouter/client-runtime/api-accounts";
import { providerInstanceInitials } from "@meshrouter/client-runtime/state/provider-instance-display";
import { tightestUsageWindow } from "@meshrouter/client-runtime/model-picker-accounts";
import { T, msg, useGT, useMessages } from "gt-react";
import { PlusIcon, Settings2Icon } from "lucide-react";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { accountLimitSections, limitWindows } from "../usage/accountLimits";
import { mainLimitWindows, useLimitClock, useLimitWords } from "../usage/AccountLimitViews";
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
  /** Opens the account's name, color, sign-in and removal. */
  onManage?: ((entry: ProviderInstanceEntry) => void) | undefined;
}

/** The account's windows, read the way every other place of limits reads them. */
function accountWindows(entry: ProviderInstanceEntry, now: number) {
  const { snapshot } = entry;
  if (!snapshot.usageLimits) return [];
  const sections = accountLimitSections(
    [
      {
        key: entry.instanceId,
        driver: entry.driverKind,
        displayName: entry.displayName,
        email: snapshot.auth.email,
        plan: snapshot.auth.label,
        accentColor: entry.accentColor,
        environments: [],
        sourceLabel: null,
        redeem: null,
        limits: snapshot.usageLimits,
      },
    ],
    now,
  );
  return sections[0]?.accounts[0]?.windows ?? [];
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
  const words = useLimitWords();
  const now = useLimitClock();
  const usage = (entry: ProviderInstanceEntry) => {
    // A key has no plan limits to read, so there is never a percentage.
    if (entry.apiProviderId !== undefined) {
      return { summary: null, lines: [gt`Usage limits unknown`] };
    }
    const tightest = tightestUsageWindow(entry.snapshot, props.model, now);
    if (!tightest) return { summary: null, lines: [gt`No limit data`] };
    const windows = accountWindows(entry, now);
    const shown = mainLimitWindows(windows);
    // A model's own allowance may be the one that stops the account, so it is listed too.
    const scoped = windows.find((window) => window.source?.id === tightest.id);
    const lines = (scoped && !shown.includes(scoped) ? [...shown, scoped] : shown).map((window) => {
      const { value, reset, percent } = words(window, now);
      return [percent === null ? value : `${window.label} ${value}`, reset]
        .filter(Boolean)
        .join(" · ");
    });
    const [headline] = limitWindows(null, [tightest]);
    return { summary: `${tightest.label} ${words(headline!, now).value}`, lines };
  };
  const label = gt({ context: "which login of a provider to use" })`Account`;
  const name = props.selected.displayName;
  const current = usage(props.selected);
  const manage = props.onManage;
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
              {current.summary ?? current.lines[0]}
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
          const lines = signedOut ? [m(msg("Not signed in"))] : usage(entry).lines;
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
                    accentColor={entry.accentColor}
                    showBadge={shouldShowInstanceBadge(entry, props.accounts)}
                    iconClassName="size-4"
                  />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className={reason ? "line-clamp-3" : "truncate"}>
                    {reason ?? entry.displayName}
                  </span>
                  {reason
                    ? null
                    : lines.map((line, index) => (
                        <span
                          key={line}
                          dir="auto"
                          className="text-xs whitespace-normal break-words text-muted-foreground tabular-nums"
                        >
                          {index === 0 && entry.apiProviderId !== undefined
                            ? `${apiHarnessLabel(entry.driverKind, m)} · ${line}`
                            : line}
                        </span>
                      ))}
                </span>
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
