import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { T, useGT, useMessages } from "gt-react";
import {
  BellIcon,
  ChevronsUpDownIcon,
  LaptopIcon,
  LogOutIcon,
  MonitorIcon,
  MonitorSmartphoneIcon,
  MonitorXIcon,
  ScaleIcon,
  SettingsIcon,
  SmartphoneIcon,
  SunMoonIcon,
  UserRoundIcon,
} from "lucide-react";
import { type KeyboardEvent, useState } from "react";

import { composerDraftHasUserContent, useComposerDraftStore } from "../../composerDraftStore";
import { requestConfirmDialog } from "../../confirmDialog";
import { isGateApp } from "../../env";
import { forgetAccountName, useAccountName } from "../../gate/accountName";
import { DevicesDialog } from "../../gate/DevicesDialog";
import { signOut, signOutEverywhere } from "../../gate/session";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { APPEARANCE_OPTIONS } from "../CommandPaletteThemeItems";
import { openComputers, openConnectPhone } from "../connect/connectEvents";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarMenuButton } from "../ui/sidebar";
import { toastManager } from "../ui/toast";

/**
 * A menu moves with Up and Down only. The appearance buttons sit in one row, so Left and Right
 * choose among them, and Up and Down leave the whole row.
 */
function moveInRow(event: KeyboardEvent<HTMLElement>) {
  const row = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
  const menu = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
  if (row === 0 && menu === 0) return;
  event.preventDefault();
  event.stopPropagation();
  const scope = row === 0 ? event.currentTarget.closest('[role="menu"]') : event.currentTarget;
  const items = Array.from(scope?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
  if (row !== 0) {
    const next = items[items.indexOf(event.target as HTMLElement) + row];
    next?.focus();
    next?.click();
    return;
  }
  const inRow = items.filter((item) => event.currentTarget.contains(item));
  const edge = items.indexOf(inRow.at(menu < 0 ? 0 : -1)!);
  items[(edge + menu + items.length) % items.length]?.focus();
}

/** Who is using this, how it looks, and the ways out. Opened from the account's name. */
export function SidebarAccountMenu({
  hasOwnComputer,
  onOpenSettings,
}: {
  /** A computer serves this page. It makes the code a phone scans. */
  hasOwnComputer: boolean;
  onOpenSettings: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const notify = useClientSettings((settings) => settings.notificationMode !== "off");
  const setNotify = async (on: boolean) => {
    // Browsers ask only inside the click, so this comes first. An iPhone tab has no Notification.
    const allowed =
      !on ||
      (typeof Notification !== "undefined" &&
        (await Notification.requestPermission()) === "granted");
    await updateClientSettings({
      notificationMode: on ? "notifications-and-sound" : "off",
      inAppNotificationsEnabled: on,
    });
    if (allowed) return;
    toastManager.add({
      type: "warning",
      title: gt`This browser blocks notifications`,
      description: gt`You will still see and hear them while MeshRouter is open. To get them in the background, allow notifications for this site in your browser.`,
    });
  };
  const account = useAccountName();
  const computer = usePrimaryEnvironment()?.label;
  const website = isGateApp();
  const OwnIcon = hasOwnComputer ? LaptopIcon : UserRoundIcon;
  const name = (website ? account.name : computer) ?? gt`Account`;
  const [devicesOpen, setDevicesOpen] = useState(false);
  const endSession = (end: () => Promise<void>) =>
    void end()
      .then(forgetAccountName)
      .catch(() =>
        toastManager.add({
          type: "error",
          title: gt`Could not sign out`,
          description: gt`You are still signed in. Try again.`,
        }),
      );
  const confirmSignOut = (question: string) =>
    requestConfirmDialog(question, { variant: "destructive", confirmLabel: gt`Sign out` });
  const signOutHere = async () => {
    const drafts = Object.values(useComposerDraftStore.getState().draftsByThreadKey);
    if (
      drafts.some((draft) => draft && composerDraftHasUserContent(draft)) &&
      !(await confirmSignOut(
        gt`Sign out? Messages you have not sent are deleted from this browser.`,
      ))
    )
      return;
    endSession(signOut);
  };
  const signOutOnEveryDevice = async () => {
    const confirmed = await confirmSignOut(
      gt`Sign out everywhere? This ends the session on every device, and messages you have not sent are deleted from this browser.`,
    );
    if (confirmed) endSession(signOutEverywhere);
  };
  const avatar = (size: string) => (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-sidebar-foreground font-semibold text-sidebar",
        size,
      )}
    >
      {website ? name.charAt(0) : <OwnIcon className="size-1/2" />}
    </span>
  );
  return (
    <>
      <Menu>
        <MenuTrigger
          render={<SidebarMenuButton aria-label={gt`Account`} className="min-w-0 flex-1" />}
        >
          {avatar("size-6 text-xs")}
          <span className="min-w-0 flex-1 truncate text-sidebar-foreground">{name}</span>
          <ChevronsUpDownIcon className="size-3.5! text-muted-foreground @max-[14.5rem]:hidden" />
        </MenuTrigger>
        <MenuPopup align="start" side="top" sideOffset={6} className="w-60">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            {avatar("size-8 text-sm")}
            <span className="flex min-w-0 flex-col wrap-anywhere">
              <span className="text-sm font-medium">{name}</span>
              {website || hasOwnComputer ? (
                <span className="text-xs text-muted-foreground">
                  {/* The space keeps the line's height until the website answers. */}
                  {website ? (account.email ?? "\u00a0") : <T>This computer</T>}
                </span>
              ) : null}
            </span>
          </div>
          <MenuSeparator />
          <div className="flex min-h-8 items-center gap-2 px-2 py-1 text-base sm:min-h-7 sm:text-sm">
            <SunMoonIcon className="-mx-0.5 size-4.5 shrink-0 text-muted-foreground opacity-80 sm:size-4" />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <T>Appearance</T>
            </span>
            <MenuPrimitive.RadioGroup
              aria-label={gt`Appearance`}
              value={appearanceMode}
              onValueChange={setAppearanceMode}
              onKeyDown={moveInRow}
              className="flex shrink-0 rounded-md bg-input/40 p-0.5"
            >
              {APPEARANCE_OPTIONS.map(({ mode, label, icon: Icon }) => (
                <MenuPrimitive.RadioItem
                  key={mode}
                  value={mode}
                  label={m(label)}
                  aria-label={m(label)}
                  title={m(label)}
                  className="flex h-5 w-7 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs data-highlighted:text-foreground not-data-checked:data-highlighted:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:data-checked:bg-input forced-colors:data-checked:outline-2 forced-colors:data-checked:outline-solid forced-colors:data-checked:-outline-offset-2"
                >
                  <Icon aria-hidden className="size-3.5" />
                </MenuPrimitive.RadioItem>
              ))}
            </MenuPrimitive.RadioGroup>
          </div>
          <MenuCheckboxItem
            variant="switch"
            checked={notify}
            onCheckedChange={(on) => void setNotify(on)}
          >
            <span className="flex min-w-0 items-center gap-2">
              <BellIcon className="-mx-0.5 text-muted-foreground opacity-80" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {m(NOTIFICATION_MODE_LABELS["notifications-and-sound"])}
              </span>
            </span>
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuItem onClick={onOpenSettings}>
            <SettingsIcon />
            {gt`Settings`}
          </MenuItem>
          {/* With no website, this computer connects phones and other computers itself. */}
          {website ? (
            <MenuItem onClick={() => setDevicesOpen(true)}>
              <MonitorSmartphoneIcon />
              <T>Devices</T>
            </MenuItem>
          ) : (
            <>
              {hasOwnComputer ? (
                <MenuItem onClick={openConnectPhone}>
                  <SmartphoneIcon />
                  <T>Connect a phone</T>
                </MenuItem>
              ) : null}
              <MenuItem onClick={openComputers}>
                <MonitorIcon />
                <T>Computers</T>
              </MenuItem>
            </>
          )}
          <MenuItem
            render={<a href="/third-party-notices.txt" target="_blank" rel="noreferrer noopener" />}
          >
            <ScaleIcon />
            <T>Open source licenses</T>
          </MenuItem>
          {website ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => void signOutHere()}>
                <LogOutIcon />
                <T>Sign out</T>
              </MenuItem>
              <MenuItem onClick={() => void signOutOnEveryDevice()}>
                <MonitorXIcon />
                <T>Sign out everywhere</T>
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
      <DevicesDialog open={devicesOpen} onOpenChange={setDevicesOpen} />
    </>
  );
}
