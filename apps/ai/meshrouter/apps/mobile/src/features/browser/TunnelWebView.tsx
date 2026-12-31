import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { OLD_X_HEADER } from "@meshrouter/contracts/legacyNames";
import { requireNativeModule, requireNativeView } from "expo";
import { useRef, type Ref } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";

import { readPreviewTunnelUrl } from "../../state/previewTunnel";
import { isComputerConnected, isLocalPortAllowed } from "./localServerAccess";
import { answerAccessRequest } from "./localServers";

export interface TunnelNavigation {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** iOS only: the page's theme-color, else its background, as #rrggbb; empty when unknown. */
  readonly pageColor?: string;
  /** iOS only: how much of the load is done, 0 to 1 in steps of 0.05. */
  readonly progress?: number;
  /** iOS only: the page asked for is showing, although parts of it may still load. */
  readonly committed?: boolean;
  /** iOS only: a page just loaded well. */
  readonly finished?: boolean;
}

const TUNNEL_FAILURE_CAUSES = [
  "environment",
  "port",
  "outdated",
  "blocked",
  "crashed",
  "download",
] as const;
type TunnelFailureCause = (typeof TUNNEL_FAILURE_CAUSES)[number];

export interface TunnelWebViewRef {
  readonly loadUrl: (url: string) => Promise<void>;
  readonly goBack: () => Promise<void>;
  readonly goForward: () => Promise<void>;
  readonly reload: () => Promise<void>;
  /** iOS only. */
  readonly stopLoading: () => Promise<void>;
}

const PreviewTunnel = requireNativeModule<{
  /** iOS only. */
  setPortRefusedHeader?(name: string): void;
  resolveAccess(requestId: string, url: string | null): void;
}>("MeshPreviewTunnel");
PreviewTunnel.setPortRefusedHeader?.(`${OLD_X_HEADER}tunnel-port-refused`);

const NativeTunnelWebView = requireNativeView<
  ViewProps & {
    readonly ref?: Ref<TunnelWebViewRef>;
    readonly environmentId: string;
    readonly url: string;
    readonly topInset?: number;
    /** `port` is the loopback port being opened. iOS only. */
    readonly onAccessRequest: (
      event: NativeSyntheticEvent<{ requestId: string; port?: number }>,
    ) => void;
    readonly onNavigationChange: (event: NativeSyntheticEvent<TunnelNavigation>) => void;
    readonly onLoadError: (
      event: NativeSyntheticEvent<{
        code: number;
        description: string;
        url: string;
        debug?: string;
        cause?: string;
      }>,
    ) => void;
    readonly onPageScroll: (event: NativeSyntheticEvent<{ y: number }>) => void;
  }
>("MeshPreviewTunnel");

/** A native webview whose localhost is the environment's loopback, reached through its tunnel. */
export function TunnelWebView({
  environmentId,
  url,
  ref,
  onNavigationChange,
  onLoadError,
  onScrollDirection,
  onAccess,
  onBlocked,
  topInset,
  ...props
}: ViewProps & {
  readonly environmentId: EnvironmentId;
  readonly url: string;
  readonly ref?: Ref<TunnelWebViewRef>;
  readonly onNavigationChange: (navigation: TunnelNavigation) => void;
  /**
   * `url` is the address that failed, or empty when the platform does not report it.
   * `unsupported` means this device's webview cannot route localhost at all.
   */
  readonly onLoadError: (failure: {
    readonly url: string;
    readonly unsupported: boolean;
    readonly description: string;
    /** What the native proxy saw, shown with the error so a report carries it. iOS only. */
    readonly debug?: string;
    /**
     * The environment was out of reach (`environment`), nothing listens (`port`), its server has
     * no tunnel (`outdated`) or this device refused the port (`blocked`). iOS only: the page
     * keeps dying (`crashed`), or a file cannot be shown (`download`) and the page stays.
     */
    readonly cause?: TunnelFailureCause;
  }) => void;
  /** Whether the last connection could get into the environment's tunnel at all. */
  readonly onAccess?: (available: boolean) => void;
  /** iOS only: the page asked for a port that is not a listed server and was not allowed. */
  readonly onBlocked?: (port: number) => void;
  /** iOS only: room at the top the page scrolls under, for a bar laid over it. */
  readonly topInset?: number;
  /** Reported every few dozen points the page scrolls; "up" also at the top. */
  readonly onScrollDirection?: (direction: "up" | "down") => void;
}) {
  const scrollY = useRef(0);
  // Styling goes on a plain View: a native view from `requireNativeView` ignores className.
  return (
    <View {...props}>
      <NativeTunnelWebView
        style={StyleSheet.absoluteFill}
        ref={ref}
        environmentId={environmentId}
        url={url}
        {...(Platform.OS === "ios" ? { topInset: topInset ?? 0 } : {})}
        onAccessRequest={({ nativeEvent: { requestId, port } }) => {
          void answerAccessRequest({
            port,
            isAllowed: (asked) => isLocalPortAllowed(environmentId, asked),
            isConnected: () => isComputerConnected(environmentId),
            readTunnelUrl: () => readPreviewTunnelUrl(environmentId),
            onBlocked,
            onAccess,
          }).then((answer) => PreviewTunnel.resolveAccess(requestId, answer));
        }}
        onNavigationChange={({ nativeEvent }) => onNavigationChange(nativeEvent)}
        onPageScroll={({ nativeEvent }) => {
          const down = nativeEvent.y > 0 && nativeEvent.y > scrollY.current;
          scrollY.current = nativeEvent.y;
          onScrollDirection?.(down ? "down" : "up");
        }}
        onLoadError={({ nativeEvent }) =>
          onLoadError({
            url: nativeEvent.url,
            // The view reports a setup failure with no URL and code -1, before any page loads.
            unsupported: nativeEvent.code === -1 && nativeEvent.url === "",
            description: nativeEvent.description,
            debug: nativeEvent.debug,
            cause: TUNNEL_FAILURE_CAUSES.find((cause) => cause === nativeEvent.cause),
          })
        }
      />
    </View>
  );
}
