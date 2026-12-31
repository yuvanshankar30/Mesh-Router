import { ArrowLeftIcon, ArrowRightIcon, ChartNoAxesColumnIcon, SettingsIcon } from "lucide-react";
import type { ReactNode } from "react";
import { T, useGT, useMessages } from "gt-react";
import { memo, useState } from "react";
import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentIdentificationMode,
} from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { isHomeDraftOpen } from "../../homeDraft";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { composerDraftHasUserContent, useComposerDraftStore } from "../../composerDraftStore";
import { requestConfirmDialog } from "../../confirmDialog";
import { isGateApp } from "../../env";
import { useAccountName } from "../../gate/accountName";
import { DevicesDialog } from "../../gate/DevicesDialog";
import { signOut, signOutEverywhere } from "../../gate/session";
import { openComputers, openConnectPhone } from "../connect/connectEvents";
import { NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { useTheme } from "../../hooks/useTheme";
import { toastManager } from "../ui/toast";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import {
  useIssuesSupported,
  usePrimaryEnvironmentId,
  usePullRequestsSupported,
} from "../../state/environments";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarUsageRing } from "./SidebarUsageRing";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt`Toggle main sidebar`}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        <div className="flex shrink-0 items-center gap-1">
          <SidebarBrand onBackdrop={backdropVariant !== null} />
          {isElectron ? (
            <div className="hidden items-center md:flex">
              <HistoryNavigationButton direction="back" onBackdrop={backdropVariant !== null} />
              <HistoryNavigationButton direction="forward" onBackdrop={backdropVariant !== null} />
            </div>
          ) : null}
        </div>
        {pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
    </div>
  );
});

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <SidebarBrandMark onBackdrop={false} />
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

function HistoryNavigationButton({
  direction,
  onBackdrop,
}: {
  direction: HistoryDirection;
  onBackdrop: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt`Go back` : gt`Go forward`;
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className={cn(
            "[-webkit-app-region:no-drag]",
            onBackdrop && "relative top-auto translate-y-0",
          )}
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant={onBackdrop ? "media-navigation" : "ghost"}
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function SidebarBrand({ onBackdrop }: { onBackdrop: boolean }) {
  const gt = useGT();
  const router = useRouter();
  return (
    <Link
      aria-label={gt`MeshRouter home`}
      className={cn(
        "relative z-10 ml-[var(--workspace-titlebar-content-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex",
        onBackdrop ? "text-white" : "text-foreground",
      )}
      onClick={(event) => {
        // Modified clicks open another tab or window.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Home would replace itself with this same draft, leaving a duplicate Back stop.
        if (isHomeDraftOpen(router)) event.preventDefault();
      }}
      to="/"
    >
      <SidebarBrandMark onBackdrop={onBackdrop} />
    </Link>
  );
}

function SidebarBrandMark({ onBackdrop }: { onBackdrop: boolean }) {
  return (
    <span
      className={cn(
        "min-w-0 truncate text-sm font-medium tracking-tight [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1",
        onBackdrop ? "text-white" : "text-foreground",
      )}
    >
      {"MeshRouter"}
    </span>
  );
}

function SidebarPageRow({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton onClick={onClick}>
        {icon}
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Theme, Wrapped and sign-out, opened from the account's name. */
export function SidebarAccountMenu({
  hasOwnComputer,
  onOpenWrapped,
}: {
  /** A computer serves this page. It makes the code a phone scans. */
  hasOwnComputer: boolean;
  onOpenWrapped: () => void;
}) {
  const gt = useGT();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const m = useMessages();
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
  const name = useAccountName() ?? gt`Account`;
  const [devicesOpen, setDevicesOpen] = useState(false);
  const endSession = (end: () => Promise<void>) =>
    void end().catch(() =>
      toastManager.add({
        type: "error",
        title: gt`Could not sign out`,
        description: gt`You are still signed in. Try again.`,
      }),
    );
  const signOutHere = async () => {
    const drafts = Object.values(useComposerDraftStore.getState().draftsByThreadKey);
    if (
      drafts.some((draft) => draft && composerDraftHasUserContent(draft)) &&
      !(await requestConfirmDialog(
        gt`Sign out? Messages you have not sent are deleted from this browser.`,
        { variant: "destructive" },
      ))
    )
      return;
    endSession(signOut);
  };
  const signOutOnEveryDevice = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Sign out everywhere? This ends the session on every device, and messages you have not sent are deleted from this browser.`,
      { variant: "destructive" },
    );
    if (confirmed) endSession(signOutEverywhere);
  };
  return (
    <>
      <Menu>
        <MenuTrigger render={<SidebarMenuButton aria-label={gt`Account`} />}>
          <span
            aria-hidden
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sidebar-foreground text-xs font-semibold text-sidebar"
          >
            {name.charAt(0)}
          </span>
          <span>{name}</span>
        </MenuTrigger>
        <MenuPopup align="start" side="top">
          <MenuRadioGroup value={appearanceMode} onValueChange={setAppearanceMode}>
            <MenuRadioItem value="system">
              <span className="flex items-center justify-between gap-4">
                <T>System</T>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
            <MenuRadioItem value="light">
              <span className="flex items-center justify-between gap-4">
                <T>Light</T>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
            <MenuRadioItem value="dark">
              <span className="flex items-center justify-between gap-4">
                <T>Dark</T>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuCheckboxItem checked={notify} onCheckedChange={(on) => void setNotify(on)}>
            {m(NOTIFICATION_MODE_LABELS["notifications-and-sound"])}
          </MenuCheckboxItem>
          <MenuItem onClick={onOpenWrapped}>
            <T>Wrapped 2026</T>
          </MenuItem>
          {/* With no website, this computer connects phones and other computers itself. */}
          {isGateApp() ? (
            <>
              <MenuItem onClick={() => setDevicesOpen(true)}>
                <T>Devices</T>
              </MenuItem>
              <MenuItem onClick={() => void signOutHere()}>
                <T>Sign out</T>
              </MenuItem>
              <MenuItem onClick={() => void signOutOnEveryDevice()}>
                <T>Sign out everywhere</T>
              </MenuItem>
            </>
          ) : (
            <>
              {hasOwnComputer && (
                <MenuItem onClick={openConnectPhone}>
                  <T>Connect a phone</T>
                </MenuItem>
              )}
              <MenuItem onClick={openComputers}>
                <T>Computers</T>
              </MenuItem>
            </>
          )}
          <MenuSeparator />
          <MenuItem
            className="text-xs text-muted-foreground"
            render={<a href="/license.txt" target="_blank" rel="noreferrer noopener" />}
          >
            <T>Open source licenses</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      <DevicesDialog open={devicesOpen} onOpenChange={setDevicesOpen} />
    </>
  );
}

/** The pages beside the chats, as rows under New and Search. */
export const SidebarPageRows = memo(function SidebarPageRows() {
  const navigate = useNavigate();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const open = (go: () => Promise<void>) => () => {
    if (isMobile) setOpenMobile(false);
    void go();
  };
  return (
    <SidebarMenu>
      {pullRequestsSupported && !hiddenEntries.includes("pullRequests") ? (
        <SidebarPageRow
          icon={<PullRequestGlyph.pullRequest />}
          label={gt`Pull requests`}
          onClick={open(() =>
            navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
          )}
        />
      ) : null}
      {issuesSupported && !hiddenEntries.includes("issues") ? (
        <SidebarPageRow
          icon={<IssueGlyph.issue />}
          label={gt({ context: "sidebar link to the list of issues" })`Issues`}
          onClick={open(() => navigate({ to: "/issues", search: readIssueListPreferences() }))}
        />
      ) : null}
      {!hiddenEntries.includes("usage") ? (
        <SidebarPageRow
          icon={<ChartNoAxesColumnIcon />}
          label={gt`Usage`}
          onClick={open(() => navigate({ to: "/usage" }))}
        />
      ) : null}
    </SidebarMenu>
  );
});

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const hasOwnComputer = usePrimaryEnvironmentId() !== null;
  const gt = useGT();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <SidebarMenu>
      {isOnUtilityPage ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            onClick={() => {
              closeMobileSidebar();
              void navigateToMainApp();
            }}
          >
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      {/* Keep room for undo and updates at the minimum sidebar width. */}
      <li className="flex list-none items-center">
        <SidebarAccountMenu
          hasOwnComputer={hasOwnComputer}
          onOpenWrapped={() => {
            closeMobileSidebar();
            void navigate({ to: "/wrapped" });
          }}
        />
        <ul className="flex list-none items-center">
          <SidebarThreadUndoNotice />
          <SidebarHostPressureWarning />
          <SidebarUpdatePill />
        </ul>
        <SharedTooltipTrigger
          render={
            <Button
              aria-label={gt`Settings`}
              size="icon-sm"
              variant="ghost-muted"
              onClick={() => {
                closeMobileSidebar();
                void navigate({ to: "/settings/$", params: { _splat: "" } });
              }}
            />
          }
          label={gt`Settings`}
          side="top"
        >
          <SettingsIcon className="size-4" />
        </SharedTooltipTrigger>
        <SidebarUsageRing
          onOpenUsage={() => {
            closeMobileSidebar();
            void navigate({ to: "/usage" });
          }}
        />
      </li>
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  isElectron,
}: {
  isElectron: boolean;
}) {
  return (
    <SidebarFooter className="@container">
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <div className={cn(isElectron && "drag-region")}>
        <SidebarUtilityMenu />
      </div>
    </SidebarFooter>
  );
});
