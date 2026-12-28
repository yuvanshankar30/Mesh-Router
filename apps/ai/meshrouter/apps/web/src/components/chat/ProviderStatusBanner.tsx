import {
  getProviderSignInEndWarning,
  providerSignInEndMessage,
} from "@t3tools/client-runtime/provider-status";
import {
  apiProgramInstaller,
  apiProgramMissingText,
  apiProgramName,
  isApiProgramMissing,
} from "@t3tools/client-runtime/api-accounts";
import { isProviderCheckPending } from "@t3tools/client-runtime/state/provider-instance-display";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { mSource, msg, T, useGT, useLocale, useMessages } from "gt-react";
import { memo, useRef, useState, useSyncExternalStore } from "react";
import { InfoIcon, XIcon } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button, InlineButton } from "../ui/button";
import type { MessageResolver } from "../../i18n/messages";
import { ProviderSignInDialog } from "../onboarding/ProviderSignInDialog";
import { PiInstallHint } from "../settings/PiInstallHint";
import { welcomeGuidesInstance } from "../../onboarding/welcomePage.logic";
import { formatProviderDriverKindLabel } from "../../providerModels";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function getIncompatibleVersion(status: ServerProvider) {
  const compatibility = status.compatibilityAdvisory;
  if (status.status === "error" && status.auth.status === "unauthenticated") return null;
  return compatibility?.status === "broken" ||
    (status.status === "ready" && compatibility?.status === "unsupported")
    ? compatibility
    : null;
}

export function isProviderStatusBannerWarning(status: ServerProvider): boolean {
  const incompatible = getIncompatibleVersion(status);
  return incompatible?.status !== "broken" && (status.status !== "error" || incompatible !== null);
}

export function getProviderStatusBannerKey(status: ServerProvider | null): string | null {
  if (!status || status.status === "disabled") return null;
  const incompatible = getIncompatibleVersion(status);
  const end = getProviderSignInEndWarning(status);
  const signInKey = end ? [end.reason] : [];
  if (incompatible) {
    return [
      status.instanceId,
      incompatible.status,
      status.version ?? "",
      incompatible.message ?? "",
      ...signInKey,
    ].join("\u0000");
  }
  if (status.status === "ready" && !end) return null;
  // Antigravity validates credentials at session start; unknown restart auth is not failure.
  if (
    status.driver === "antigravity" &&
    status.installed &&
    status.status === "warning" &&
    status.auth.status === "unknown"
  ) {
    return null;
  }
  return [
    status.instanceId,
    status.status,
    status.auth.status,
    status.message ?? "",
    ...signInKey,
  ].join("\u0000");
}

export function shouldShowProviderStatusBanner(
  status: ServerProvider | null,
  isDismissed: boolean,
): boolean {
  return getProviderStatusBannerKey(status) !== null && !isDismissed;
}

// Built-in instance ids such as `codex` repeat across environments.
export function getProviderStatusDismissalKey(
  environmentId: string | undefined,
  status: ServerProvider | null,
): string | null {
  const bannerKey = getProviderStatusBannerKey(status);
  return bannerKey === null ? null : `${environmentId ?? ""}\u0000${bannerKey}`;
}

// A dismissal lasts the session, not one view, so opening another thread cannot bring it back.
const sessionDismissedProviderStatusBannerKeys = new Set<string>();
const dismissalListeners = new Set<() => void>();

export function dismissProviderStatusBannerForSession(bannerKey: string | null): void {
  if (bannerKey === null || sessionDismissedProviderStatusBannerKeys.has(bannerKey)) return;
  sessionDismissedProviderStatusBannerKeys.add(bannerKey);
  for (const listener of dismissalListeners) listener();
}

export function isProviderStatusBannerDismissedForSession(bannerKey: string | null): boolean {
  return bannerKey !== null && sessionDismissedProviderStatusBannerKeys.has(bannerKey);
}

function subscribeToDismissals(listener: () => void) {
  dismissalListeners.add(listener);
  return () => dismissalListeners.delete(listener);
}

export function useProviderStatusBannerDismissed(bannerKey: string | null): boolean {
  return useSyncExternalStore(subscribeToDismissals, () =>
    isProviderStatusBannerDismissedForSession(bannerKey),
  );
}

export function hasProviderSetup(status: ServerProvider): boolean {
  return (
    status.driver === "antigravity" ||
    status.setup?.canAuthenticate === true ||
    status.setup?.canInstall === true
  );
}

/**
 * What the Welcome page can do for a provider the server can set up: install a CLI that was never
 * installed, or sign in a signed-out one. Null for every other state, which keeps its usual banner.
 */
export function welcomeSetupFor(status: ServerProvider): "install" | "signIn" | null {
  if (isProviderCheckPending(status)) return null;
  if (!status.installed) return status.setup?.canInstall === true ? "install" : null;
  return status.auth.status === "unauthenticated" && status.setup?.canAuthenticate === true
    ? "signIn"
    : null;
}

/** Components pass `useMessages()` so the message follows a language switch. */
export function getProviderStatusMessage(
  status: ServerProvider,
  resolve: MessageResolver = mSource,
): string {
  if (
    status.auth.status !== "unauthenticated" &&
    status.compatibilityAdvisory?.status === "broken" &&
    status.compatibilityAdvisory.message
  ) {
    return status.compatibilityAdvisory.message;
  }
  if (isApiProgramMissing(status)) return apiProgramMissingText(status.driver, resolve);
  if (status.message) return status.message;
  const providerName = status.displayName?.trim() || formatProviderDriverKindLabel(status.driver);
  if (!status.installed && hasProviderSetup(status)) {
    return resolve(
      msg`Open provider setup to install ${{ provider: formatProviderDriverKindLabel(status.driver) }} on this environment.`,
    );
  }
  if (status.auth.status === "unauthenticated") {
    if (hasProviderSetup(status)) {
      return status.driver === "antigravity"
        ? resolve(msg("Open provider setup to sign in with Google."))
        : resolve(msg("Open provider setup to sign in."));
    }
    return resolve(msg("Sign in via the CLI to authenticate again."));
  }
  return status.status === "ready"
    ? resolve(msg("No models are available for this provider."))
    : status.status === "error"
      ? resolve(msg`${{ provider: providerName }} provider is unavailable.`)
      : resolve(msg`${{ provider: providerName }} provider has limited availability.`);
}

export function getProviderStatusBannerMessage(
  status: ServerProvider,
  messages: MessageResolver,
  locale: string,
): string {
  const incompatible = getIncompatibleVersion(status);
  const signInWarning = providerSignInEndMessage(
    getProviderSignInEndWarning(status),
    messages,
    locale,
  );
  const existingMessage =
    signInWarning && status.status === "ready" && !incompatible && status.models.length > 0
      ? status.message
      : (incompatible?.message ?? getProviderStatusMessage(status, messages));
  return [existingMessage, signInWarning].filter(Boolean).join("\n");
}

export const ProviderStatusBanner = memo(function ProviderStatusBanner({
  environmentId,
  onDismiss,
  onOpenProviderSetup,
  status,
}: {
  environmentId: EnvironmentId;
  onDismiss: () => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  status: ServerProvider | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const canRefresh = useAtomValue(serverEnvironment.refreshProviders.permissionAtom(environmentId));
  // Welcome refuses Set up without this, so the banner offers it only with it.
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    label: "Refresh provider status",
  });
  const refreshingRef = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [signingIn, setSigningIn] = useState<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
    readonly instanceId: ProviderInstanceId;
    readonly name: string;
  } | null>(null);
  // Beside every banner state, so it stays open while signing in changes or clears the banner.
  const signInDialog = signingIn ? (
    <ProviderSignInDialog {...signingIn} onClose={() => setSigningIn(null)} />
  ) : null;

  const refresh = async () => {
    if (!status || !canRefresh || refreshingRef.current) return;
    refreshingRef.current = true;
    setIsRefreshing(true);
    await refreshProviders({
      environmentId,
      input: { instanceId: status.instanceId, refreshModels: true },
    });
    refreshingRef.current = false;
    setIsRefreshing(false);
  };

  if (!status || getProviderStatusBannerKey(status) === null) {
    return (
      <>
        {null}
        {signInDialog}
      </>
    );
  }

  const providerName = status.displayName?.trim() || formatProviderDriverKindLabel(status.driver);
  // An API account has nothing to set up itself: its program is installed on that one's account.
  const installer = apiProgramInstaller(status, providers ?? []);
  const setup = canManageProviders ? welcomeSetupFor(installer ?? status) : null;
  // Welcome sets up only its first-class rows; another instance signs in from a dialog here.
  const openSetup = () => {
    const policy = appAtomRegistry.get(
      serverEnvironment.configValueAtom(environmentId),
    )?.managedPolicy;
    const allowed = (
      appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? []
    ).filter((provider) => isManagedDriverAllowed(policy, provider.driver));
    const { instanceId } = installer ?? status;
    if (welcomeGuidesInstance(allowed, instanceId)) {
      void navigate({
        to: "/welcome",
        search: { setup: instanceId },
        hash: `agents:${environmentId}`,
      });
    } else {
      setSigningIn({
        environmentId,
        environmentLabel: computer,
        instanceId,
        name: installer ? apiProgramName(status.driver) : providerName,
      });
    }
  };
  const computer =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt`this computer`;
  if (setup !== null) {
    return (
      <>
        <div className="pointer-events-auto mx-auto w-fit max-w-[calc(100%-2rem)] pt-3">
          <Alert role="status" surface="glass" controlAlignment="first-line">
            <InfoIcon />
            <AlertTitle>
              {installer
                ? gt`${{ program: apiProgramName(status.driver) }} is not installed on ${{ computer }}`
                : setup === "install"
                  ? gt`${{ provider: providerName }} is not set up on ${{ computer }}`
                  : gt`${{ provider: providerName }} is not signed in on ${{ computer }}`}
            </AlertTitle>
            <AlertDescription>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {installer
                    ? gt`${{ provider: providerName }} runs on it. You don't need to sign in to it for this account.`
                    : setup === "install"
                      ? gt`Install it and sign in. It takes about a minute.`
                      : gt`Sign in to use it here.`}
                </span>
                <Button size="xs" onClick={openSetup}>
                  {installer
                    ? gt`Install ${{ agent: apiProgramName(status.driver) }}`
                    : gt`Set up ${{ provider: providerName }}`}
                </Button>
              </div>
            </AlertDescription>
            <AlertAction>
              <Button
                aria-label={gt`Dismiss ${{ provider: providerName }} setup`}
                onClick={onDismiss}
                size="icon-xs"
                variant="ghost-muted"
              >
                <XIcon />
              </Button>
            </AlertAction>
          </Alert>
        </div>
        {signInDialog}
      </>
    );
  }
  const isUnauthenticated = status.status === "error" && status.auth.status === "unauthenticated";
  const incompatible = getIncompatibleVersion(status);
  const title = isUnauthenticated
    ? gt`${{ provider: providerName }} is unauthenticated`
    : incompatible
      ? incompatible.status === "broken"
        ? gt`${{ provider: providerName }} ${{ version: status.version ?? "" }} is known to be broken`
        : gt`${{ provider: providerName }} ${{ version: status.version ?? "" }} is unsupported`
      : gt`${{ provider: providerName }} provider status`;
  const signInWarning = getProviderSignInEndWarning(status);
  const message = getProviderStatusBannerMessage(status, messages, locale);
  const isWarning = isProviderStatusBannerWarning(status);

  return (
    <>
      <div className="pointer-events-auto mx-auto w-fit max-w-[calc(100%-2rem)] pt-3">
        <Alert
          variant={isWarning ? "warning" : "error"}
          role={incompatible && incompatible.status !== "broken" ? "status" : "alert"}
          surface="glass"
          controlAlignment="first-line"
        >
          <InfoIcon />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>
            <div className="flex flex-col gap-2">
              {/* The hint says Pi is missing itself, with the command that puts it there. */}
              {status.driver === "pi" && isApiProgramMissing(status) ? (
                <PiInstallHint
                  environmentId={environmentId}
                  environmentLabel={computer}
                  instanceId={status.instanceId}
                />
              ) : (
                <SharedTooltipTrigger
                  render={<div className="line-clamp-3" />}
                  label={message}
                  className="whitespace-pre-wrap"
                >
                  {message}
                </SharedTooltipTrigger>
              )}
              <div className="flex flex-wrap items-center justify-end gap-3">
                {onOpenProviderSetup && hasProviderSetup(status) ? (
                  <InlineButton onClick={() => onOpenProviderSetup(status.instanceId)}>
                    <T>Open provider setup</T>
                  </InlineButton>
                ) : null}
                <Button
                  aria-label={gt`Refresh ${{ provider: providerName }} provider status`}
                  disabled={!canRefresh || isRefreshing}
                  onClick={() => void refresh()}
                  size="xs"
                  variant="outline"
                >
                  <RefreshIcon />
                  {isRefreshing ? gt`Refreshing...` : gt`Refresh`}
                </Button>
              </div>
            </div>
          </AlertDescription>
          <AlertAction>
            <Button
              aria-label={
                status.status === "error"
                  ? gt`Dismiss ${{ provider: providerName }} provider error`
                  : status.status === "warning" || signInWarning
                    ? gt`Dismiss ${{ provider: providerName }} provider warning`
                    : status.status === "ready"
                      ? gt`Dismiss ${{ provider: providerName }} provider ready`
                      : gt`Dismiss ${{ provider: providerName }} provider disabled`
              }
              onClick={onDismiss}
              size="icon-xs"
              variant="ghost-muted"
            >
              <XIcon />
            </Button>
          </AlertAction>
        </Alert>
      </div>
      {signInDialog}
    </>
  );
});
