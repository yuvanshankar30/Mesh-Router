import type { ReactNode, Ref } from "react";
import { act, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { TunnelNavigation } from "./TunnelWebView";

interface WebViewProps {
  url: string;
  ref?: Ref<{ reload: () => void }>;
  onBlocked: (port: number) => void;
  onNavigationChange: (navigation: TunnelNavigation) => void;
  onLoadError: (failure: {
    url: string;
    unsupported: boolean;
    description: string;
    debug?: string;
    cause?: "blocked";
  }) => void;
}

const { allowLocalPort, reload, webView } = vi.hoisted(() => ({
  allowLocalPort: vi.fn(),
  reload: vi.fn(),
  webView: { current: null as unknown },
}));

const { Children, loaded } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  loaded: [] as string[],
}));

vi.mock("react-native", () => ({
  View: Children,
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: Children }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ goBack: vi.fn() }) }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: (props: {
    title: string;
    detail: string;
    actionLabel?: string;
    onAction?: () => void;
  }) => (
    <>
      <h1>{props.title}</h1>
      <p>{props.detail}</p>
      {props.actionLabel ? (
        <button type="button" onClick={props.onAction}>
          {props.actionLabel}
        </button>
      ) : null}
    </>
  ),
}));
vi.mock("./localServerAccess", () => ({ allowLocalPort }));
vi.mock("../../state/entities", () => ({ useEnvironmentPreviewTunnelOff: () => false }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ presentationById: new Map() }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
vi.mock("./BrowserBar", () => ({
  BrowserChrome: (props: {
    children: (page: { topInset: number; onScrollDirection: () => void }) => ReactNode;
  }) => <>{props.children({ topInset: 0, onScrollDirection: () => {} })}</>,
}));
vi.mock("./TunnelWebView", () => ({
  TunnelWebView: (props: WebViewProps) => {
    loaded.push(props.url);
    webView.current = props;
    useImperativeHandle(props.ref, () => ({ reload }));
    return null;
  },
}));

import { LocalPreviewRouteScreen } from "./LocalPreviewRouteScreen";

it("gives the webview only web addresses from the route, on open and on a later link", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const show = (url: string) => {
    loaded.length = 0;
    act(() =>
      root.render(<LocalPreviewRouteScreen route={{ params: { environmentId: "env-1", url } }} />),
    );
    return loaded.at(-1);
  };

  try {
    expect(show("http://0.0.0.0:5173/app")).toBe("http://localhost:5173/app");
    expect(show("javascript:document.title='x'")).toBe("");
    expect(show("https://example.com/docs")).toBe("https://example.com/docs");
    expect(show("file:///data/local/tmp/a.html")).toBe("");
    expect(show("intent://example.com#Intent;scheme=http;end")).toBe("");
  } finally {
    act(() => root.unmount());
  }
});

function open(url: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(<LocalPreviewRouteScreen route={{ params: { environmentId: "env-1", url } }} />),
  );
  return {
    text: () => container.textContent,
    page: () => webView.current as WebViewProps,
    press: (label: string) => {
      const button = [...container.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === label,
      );
      expect(button, label).toBeDefined();
      act(() => button!.click());
    },
    close: () => act(() => root.unmount()),
  };
}

const failure = (url: string, extra: { debug?: string; cause?: "blocked" }) => ({
  url,
  unsupported: false,
  description: "failed",
  ...extra,
});

it("asks before opening a page on a port that is not a listed server", () => {
  const screen = open("http://localhost:8765");
  try {
    act(() => {
      screen.page().onBlocked(8765);
      screen.page().onLoadError(failure("http://localhost:8765/", { cause: "blocked" }));
    });
    expect(screen.text()).toContain("Port 8765 isn't a listed server");
    screen.press("Open port 8765");
    expect(allowLocalPort).toHaveBeenLastCalledWith("env-1", 8765);
    expect(reload).toHaveBeenCalled();
    expect(screen.text()).not.toContain("isn't a listed server");
  } finally {
    screen.close();
  }
});

it("offers to allow another port a loaded page asked for", () => {
  reload.mockClear();
  const screen = open("http://localhost:5173");
  try {
    act(() => screen.page().onBlocked(8000));
    expect(screen.text()).toContain("This page also asked for port 8000.");
    screen.press("Allow");
    expect(allowLocalPort).toHaveBeenLastCalledWith("env-1", 8000);
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.text()).not.toContain("port 8000");
  } finally {
    screen.close();
  }
});

it("drops a refused port once another page starts loading", () => {
  const screen = open("http://localhost:5173");
  const navigate = (url: string, loading: boolean) =>
    act(() =>
      screen
        .page()
        .onNavigationChange({ url, title: "", loading, canGoBack: false, canGoForward: false }),
    );
  try {
    navigate("http://localhost:5173/", true);
    act(() => screen.page().onBlocked(8000));
    // The same load reports again as its title and address settle.
    navigate("http://localhost:5173/", true);
    navigate("http://localhost:5173/", false);
    expect(screen.text()).toContain("This page also asked for port 8000.");
    navigate("http://localhost:3000/", true);
    expect(screen.text()).not.toContain("port 8000");
  } finally {
    screen.close();
  }
});

it("says HTTPS localhost servers are not supported", () => {
  const screen = open("https://localhost:8443");
  try {
    expect(screen.text()).toContain("HTTPS servers aren't supported yet");
  } finally {
    screen.close();
  }
});

it("does not say nothing listens when the server answered", () => {
  const screen = open("http://localhost:5432");
  try {
    act(() => screen.page().onLoadError(failure("http://localhost:5432/", { debug: "-1017" })));
    expect(screen.text()).toContain("Couldn't load this page");
    expect(screen.text()).not.toContain("Nothing is listening");
  } finally {
    screen.close();
  }
});
