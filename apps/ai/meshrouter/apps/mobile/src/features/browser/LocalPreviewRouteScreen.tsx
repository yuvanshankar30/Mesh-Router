import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { normalizePreviewUrl } from "@meshrouter/shared/preview";
import { useMessages, msg, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, Pressable, Share, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";

import { useDeadlinePassed } from "../../lib/clock";
import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { localPreviewUrlForDevice, loopbackUrlForDevice } from "./browserTabs";
import { allowLocalPort } from "./localServerAccess";
import { typedAddress } from "./localServers";
import { TunnelWebView, type TunnelNavigation, type TunnelWebViewRef } from "./TunnelWebView";

/** How long the error cover still waits for the whole page once the page itself shows. */
const UNCOVER_MS = 3_000;

type LocalPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly url: string;
}>;

export function LocalPreviewRouteScreen({ route }: LocalPreviewRouteScreenProps) {
  const navigation = useNavigation();
  return (
    <LocalPreviewScreen
      environmentId={EnvironmentId.make(route.params.environmentId)}
      url={route.params.url}
      onClose={() => navigation.goBack()}
    />
  );
}

/**
 * Another environment's localhost page rendered by this device's own webview, full screen or, with
 * `onMaximize`, in the inspector pane.
 */
export function LocalPreviewScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly url: string;
  readonly onClose: () => void;
  readonly onMaximize?: (url: string) => void;
}) {
  const m = useMessages();
  const { environmentId, onMaximize } = props;
  const gt = useGT();
  const initialUrl = forDevice(props.url);
  const environmentLabel =
    useEnvironments().presentationById.get(environmentId)?.entry.target.label ??
    gt({ context: "stands in for an environment name in a sentence" })`the computer`;
  const { themeVariables } = useAppearancePreferences();
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const webView = useRef<TunnelWebViewRef>(null);
  const [requested, setRequested] = useState(initialUrl);
  const [page, setPage] = useState<TunnelNavigation | null>(null);
  // What the error cover says, taken when the load failed so a retry does not change it early.
  const [failure, setFailure] = useState<{
    readonly disconnected: boolean;
    readonly outdated: boolean;
    /** The tunnel worked, but what answered did not load as a page. */
    readonly answered: boolean;
    readonly crashed: boolean;
    readonly debug: string | undefined;
  } | null>(null);
  // When a page that shows under the cover, but never stops loading, takes the cover away.
  const [uncoverAt, setUncoverAt] = useState<number | null>(null);
  const uncovered = useDeadlinePassed(uncoverAt);
  if (uncovered) {
    setUncoverAt(null);
    setFailure(null);
  }
  const failed = failure !== null;
  // Whether the last tunnel request got into the environment at all.
  const reached = useRef(true);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  // Ports this device refused the page, until they are allowed.
  const [blocked, setBlocked] = useState<ReadonlyArray<number>>([]);
  // After a failed load the webview reports no URL, so the address stays on the one asked for.
  const current = (!failed && page?.url) || requested;
  const local = loopbackUrlForDevice(current) !== null;
  const https = local && current.startsWith("https:");
  const currentPort = Number(portOf(current));
  // The page itself was refused, or it loaded and only asked for another port.
  const refusedPage = failed && blocked.includes(currentPort);
  const askedPort = blocked.find((port) => !(failed && port === currentPort));

  const open = (value: string) => {
    const typed = typedAddress(value);
    const normalized = typed === null ? null : normalizedOrNull(typed);
    const next = normalized === null ? null : forDevice(normalized);
    const port = next !== null && loopbackUrlForDevice(next) !== null ? Number(portOf(next)) : null;
    if (next === null || port === 0) {
      Dialog.alert(m(msg("Could not open this address")), m(msg("Enter an http or https URL.")));
      return;
    }
    // A port the person typed is their choice. An address sent as it already stood is not: a
    // page may have put it there, and the cover asks about that one.
    if (port !== null && value !== current) allowLocalPort(environmentId, port);
    setFailure(null);
    setBlocked([]);
    setRequested(next);
    void webView.current?.loadUrl(next);
  };
  // The cover stays until the page has loaded well, so a retry that fails again never blinks.
  const retry = () => void webView.current?.reload();
  const allow = (port: number) => {
    allowLocalPort(environmentId, port);
    setFailure(null);
    setBlocked((ports) => ports.filter((candidate) => candidate !== port));
    void webView.current?.reload();
  };
  // A step through history can stay within one page, which never reports a finished load.
  const back = () => {
    setFailure(null);
    void webView.current?.goBack();
  };
  const forward = () => {
    setFailure(null);
    void webView.current?.goForward();
  };
  const canGoBack = page?.canGoBack ?? false;
  const pageColor =
    failed || https || tunnelOff || unsupported !== null ? null : page?.pageColor || null;

  return (
    // Full screen spans the Duo's rail, so it insets its own sides; the pane is inset already.
    <SafeAreaView
      edges={onMaximize ? [] : ["left", "right"]}
      style={{ flex: 1, backgroundColor: pageColor ?? themeVariables["--color-sheet-solid"] }}
    >
      <BrowserChrome
        scrollsUnderBar
        inPane={onMaximize !== undefined}
        holdExpanded={failed || https}
        bar={{
          url: current,
          editable: true,
          canGoBack,
          onClose: props.onClose,
          onBack: back,
          canGoForward: page?.canGoForward ?? false,
          onForward: forward,
          loading: page?.loading ?? false,
          progress: page?.progress,
          onStop: Platform.OS === "ios" ? () => void webView.current?.stopLoading() : undefined,
          onShare: current ? () => share(current) : undefined,
          onReload: retry,
          onSubmit: open,
          onMaximize: onMaximize ? () => onMaximize(current) : undefined,
          pageColor,
        }}
      >
        {({ topInset, onScrollDirection }) => (
          <>
            <TunnelWebView
              key={environmentId}
              ref={webView}
              className="flex-1"
              environmentId={environmentId}
              url={initialUrl}
              topInset={topInset}
              onNavigationChange={(next) => {
                // Android does not report a finished load, so a new one takes the cover there.
                // On iOS a page that shows and was stopped counts too.
                const settled = next.finished || (next.committed && !next.loading);
                if (Platform.OS === "ios" ? settled : next.loading) setFailure(null);
                setUncoverAt((at) =>
                  failed && next.committed && !settled ? (at ?? Date.now() + UNCOVER_MS) : null,
                );
                // Refusals belong to the page that asked, so a new load starts with none. A
                // retry under the cover keeps them, or the cover would change its words.
                if (next.loading && !page?.loading && !failed) setBlocked([]);
                if (next.finished) {
                  const loaded = Number(portOf(next.url));
                  setBlocked((ports) => ports.filter((port) => port !== loaded));
                }
                setPage(next);
              }}
              onScrollDirection={onScrollDirection}
              onAccess={(available) => {
                reached.current = available;
              }}
              onBlocked={(port) =>
                setBlocked((ports) => (ports.includes(port) ? ports : [...ports, port]))
              }
              onLoadError={(error) => {
                if (error.unsupported) return setUnsupported(error.description);
                if (error.cause === "download") {
                  return Dialog.alert(gt`This file can't be opened here.`);
                }
                // A link to another port fails with that port's address, not the one typed earlier.
                if (error.url) setRequested(error.url);
                // A retry that got as far as another failure is no longer refused.
                if (error.cause && error.cause !== "blocked") {
                  const port = Number(portOf(error.url));
                  setBlocked((ports) => ports.filter((candidate) => candidate !== port));
                }
                setUncoverAt(null);
                setFailure({
                  // Without a cause, a refused tunnel request reported through onAccess stands in.
                  disconnected: error.cause ? error.cause === "environment" : !reached.current,
                  outdated: error.cause === "outdated",
                  answered: !error.cause && Boolean(error.debug),
                  crashed: error.cause === "crashed",
                  debug: error.debug,
                });
              }}
            />
            {tunnelOff ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt`${{ environment: environmentLabel }} doesn't share its localhost`}
                    detail={gt`The preview tunnel is off there, so its local servers only open in the streamed browser.`}
                  />
                </View>
              </View>
            ) : unsupported !== null ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt`This device can't open localhost pages`}
                    detail={gt`${{ reason: unsupported }} You can still use the streamed browser for this tab.`}
                  />
                </View>
              </View>
            ) : https ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt`HTTPS servers aren't supported yet`}
                    detail={gt`Run the server over http, or open it in the streamed browser.`}
                  />
                </View>
              </View>
            ) : refusedPage ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt`Port ${{ port: currentPort }} isn't a listed server`}
                    detail={gt`MeshRouter didn't see a chat on ${{ environment: environmentLabel }} start it. Open it only if you know what it is.`}
                    actionLabel={gt`Open port ${{ port: currentPort }}`}
                    onAction={() => allow(currentPort)}
                  />
                </View>
              </View>
            ) : failure ? (
              // Opaque, so the webview's own error page never shows through the sheet color.
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={
                      failure.outdated
                        ? gt`Update MeshRouter on ${{ environment: environmentLabel }}`
                        : failure.disconnected
                          ? gt`Not connected to ${{ environment: environmentLabel }}`
                          : failure.crashed || (local && failure.answered)
                            ? gt`Couldn't load this page`
                            : gt`Can't reach ${{ host: hostOf(current) }}`
                    }
                    detail={
                      failure.outdated
                        ? gt`${{ environment: environmentLabel }} runs a version of MeshRouter that can't open its localhost pages on this device. Update it there, then try again.`
                        : failure.disconnected
                          ? gt`Pages on ${{ environment: environmentLabel }}’s localhost load through its connection. Try again once it reconnects.`
                          : failure.crashed
                            ? gt`The page stopped working.`
                            : local && failure.answered
                              ? gt`Something answered on port ${{ port: portOf(current) }}, but not with a page iPhone can show. HTTPS servers aren't supported yet.`
                              : gt`Nothing is listening on port ${{ port: portOf(current) }} on ${{ environment: environmentLabel }}. Start the server there, then try again.`
                    }
                    actionLabel={gt`Try again`}
                    onAction={retry}
                  />
                  {failure.debug ? (
                    <AppText
                      selectable
                      className="px-6 text-center font-mono text-xs text-foreground-muted"
                    >
                      {failure.debug}
                    </AppText>
                  ) : null}
                </View>
              </View>
            ) : null}
            {askedPort !== undefined && !tunnelOff && unsupported === null && !https ? (
              <View className="absolute inset-x-3 bottom-10 flex-row items-center gap-3 self-center rounded-2xl bg-secondary px-4 py-2">
                <AppText className="min-w-0 flex-1 text-sm text-foreground">
                  {gt`This page also asked for port ${{ port: askedPort }}.`}
                </AppText>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => allow(askedPort)}
                  className="min-h-11 justify-center px-2 active:opacity-70"
                >
                  <AppText className="font-mesh-medium text-sm text-primary-text">
                    {gt({ context: "verb, confirm button" })`Allow`}
                  </AppText>
                </Pressable>
              </View>
            ) : null}
          </>
        )}
      </BrowserChrome>
    </SafeAreaView>
  );
}

function portOf(value: string): string {
  try {
    const url = new URL(value);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  } catch {
    return "?";
  }
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

// iOS shares the address as a link, with Copy among the choices; Android only takes text.
function share(url: string): void {
  void Share.share(Platform.OS === "ios" ? { url } : { message: url });
}

// A route URL that is not a web address opens the preview empty, ready for one to be typed.
function forDevice(url: string): string {
  return localPreviewUrlForDevice(url) ?? "";
}

function normalizedOrNull(value: string): string | null {
  try {
    return normalizePreviewUrl(value);
  } catch {
    return null;
  }
}
