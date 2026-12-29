import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { normalizePreviewUrl } from "@t3tools/shared/preview";
import { useMessages, msg, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";

import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { localPreviewUrlForDevice, loopbackUrlForDevice } from "./browserTabs";
import { allowLocalPort } from "./localServerAccess";
import { TunnelWebView, type TunnelNavigation, type TunnelWebViewRef } from "./TunnelWebView";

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
    gt({ context: "stands in for an environment name in a sentence" })`the environment`;
  const { themeVariables } = useAppearancePreferences();
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const webView = useRef<TunnelWebViewRef>(null);
  const [requested, setRequested] = useState(initialUrl);
  const [page, setPage] = useState<TunnelNavigation | null>(null);
  const [failed, setFailed] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [debug, setDebug] = useState<string | undefined>(undefined);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  // Ports this device refused the page, until they are allowed.
  const [blocked, setBlocked] = useState<ReadonlyArray<number>>([]);
  // The tunnel worked, but what answered did not load as a page.
  const [answered, setAnswered] = useState(false);
  // After a failed load the webview reports no URL, so the address stays on the one asked for.
  const current = (!failed && page?.url) || requested;
  const local = loopbackUrlForDevice(current) !== null;
  const https = local && current.startsWith("https:");
  const currentPort = Number(portOf(current));
  // The page itself was refused, or it loaded and only asked for another port.
  const refusedPage = failed && blocked.includes(currentPort);
  const askedPort = blocked.find((port) => !(failed && port === currentPort));

  const open = (value: string) => {
    const normalized = normalizedOrNull(value);
    const next = normalized === null ? null : forDevice(normalized);
    if (next === null) {
      Dialog.alert(m(msg("Could not open this address")), m(msg("Enter an http or https URL.")));
      return;
    }
    setFailed(false);
    setBlocked([]);
    setRequested(next);
    void webView.current?.loadUrl(next);
  };
  const retry = () => {
    setFailed(false);
    setBlocked([]);
    void webView.current?.reload();
  };
  const allow = (port: number) => {
    allowLocalPort(environmentId, port);
    setFailed(false);
    setBlocked((ports) => ports.filter((candidate) => candidate !== port));
    void webView.current?.reload();
  };
  const back = () => void webView.current?.goBack();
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
                if (next.loading) setFailed(false);
                // Refusals belong to the page that asked, so a new load starts with none.
                if (next.loading && !page?.loading) setBlocked([]);
                setPage(next);
              }}
              onScrollDirection={onScrollDirection}
              onAccess={(available) => setDisconnected(!available)}
              onBlocked={(port) =>
                setBlocked((ports) => (ports.includes(port) ? ports : [...ports, port]))
              }
              onLoadError={(failure) => {
                if (failure.unsupported) return setUnsupported(failure.description);
                // A link to another port fails with that port's address, not the one typed earlier.
                if (failure.url) setRequested(failure.url);
                setDebug(failure.debug);
                // Without a cause, a refused tunnel request reported through onAccess stands in.
                if (failure.cause) setDisconnected(failure.cause === "environment");
                setOutdated(failure.cause === "outdated");
                setAnswered(!failure.cause && Boolean(failure.debug));
                setFailed(true);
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
            ) : failed ? (
              // Opaque, so the webview's own error page never shows through the sheet color.
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={
                      outdated
                        ? gt`Update MeshRouter on ${{ environment: environmentLabel }}`
                        : disconnected
                          ? gt`Not connected to ${{ environment: environmentLabel }}`
                          : local && answered
                            ? gt`Couldn't load this page`
                            : gt`Can't reach ${{ host: hostOf(current) }}`
                    }
                    detail={
                      outdated
                        ? gt`${{ environment: environmentLabel }} runs a version of MeshRouter that can't open its localhost pages on this device. Update it there, then try again.`
                        : disconnected
                          ? gt`Pages on ${{ environment: environmentLabel }}’s localhost load through its connection. Try again once it reconnects.`
                          : local && answered
                            ? gt`Something answered on port ${{ port: portOf(current) }}, but not with a page iPhone can show. HTTPS servers aren't supported yet.`
                            : gt`Nothing is listening on port ${{ port: portOf(current) }} on ${{ environment: environmentLabel }}. Start the server there, then try again.`
                    }
                    actionLabel={gt`Try again`}
                    onAction={retry}
                  />
                  {debug ? (
                    <AppText
                      selectable
                      className="px-6 text-center font-mono text-xs text-foreground-muted"
                    >
                      {debug}
                    </AppText>
                  ) : null}
                </View>
              </View>
            ) : null}
            {askedPort !== undefined && !tunnelOff && unsupported === null && !https ? (
              <View className="absolute inset-x-3 bottom-10 flex-row items-center gap-3 self-center rounded-2xl border border-border bg-card px-4 py-2 shadow-md shadow-black/10">
                <AppText className="min-w-0 flex-1 text-sm text-foreground">
                  {gt`This page also asked for port ${{ port: askedPort }}.`}
                </AppText>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => allow(askedPort)}
                  className="min-h-11 justify-center px-2 active:opacity-70"
                >
                  <AppText className="font-t3-bold text-sm text-primary-text">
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
