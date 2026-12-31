import type { ReactNode, Ref } from "react";
import { act, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { TunnelNavigation } from "./TunnelWebView";

type Cause = "environment" | "port" | "blocked" | "crashed" | "download";

interface WebViewProps {
  url: string;
  ref?: Ref<Record<string, unknown>>;
  onAccess: (available: boolean) => void;
  onBlocked: (port: number) => void;
  onNavigationChange: (navigation: TunnelNavigation) => void;
  onLoadError: (failure: {
    url: string;
    unsupported: boolean;
    description: string;
    debug?: string;
    cause?: Cause;
  }) => void;
}

interface Bar {
  url: string;
  canGoForward: boolean;
  loading: boolean;
  progress?: number;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onStop?: () => void;
  onShare?: () => void;
  onSubmit: (value: string) => void;
}

const { alert, allowLocalPort, bar, native, share, webView } = vi.hoisted(() => ({
  alert: vi.fn(),
  allowLocalPort: vi.fn(),
  bar: { current: null as unknown },
  native: {
    goBack: vi.fn(),
    goForward: vi.fn(),
    loadUrl: vi.fn(),
    reload: vi.fn(),
    stopLoading: vi.fn(),
  },
  share: vi.fn(),
  webView: { current: null as unknown },
}));
const { reload } = native;

const { Children, loaded } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  loaded: [] as string[],
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Share: { share },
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
vi.mock("../../components/ui/Dialog", () => ({ alert }));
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
    bar: unknown;
    children: (page: { topInset: number; onScrollDirection: () => void }) => ReactNode;
  }) => {
    bar.current = props.bar;
    return <>{props.children({ topInset: 0, onScrollDirection: () => {} })}</>;
  },
}));
vi.mock("./TunnelWebView", () => ({
  TunnelWebView: (props: WebViewProps) => {
    loaded.push(props.url);
    webView.current = props;
    useImperativeHandle(props.ref, () => native);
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
    bar: () => bar.current as Bar,
    navigate: (url: string, extra: Partial<TunnelNavigation>) =>
      act(() =>
        (webView.current as WebViewProps).onNavigationChange({
          url,
          title: "",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          ...extra,
        }),
      ),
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

const failure = (url: string, extra: { debug?: string; cause?: Cause }) => ({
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

it("opens a typed port as localhost, allowed because the person chose it", () => {
  allowLocalPort.mockClear();
  native.loadUrl.mockClear();
  const screen = open("http://localhost:5173");
  try {
    act(() => screen.bar().onSubmit("8765/admin"));
    expect(allowLocalPort).toHaveBeenLastCalledWith("env-1", 8765);
    expect(native.loadUrl).toHaveBeenLastCalledWith("http://localhost:8765/admin");
    act(() => screen.bar().onSubmit("localhost:3000"));
    expect(allowLocalPort).toHaveBeenLastCalledWith("env-1", 3000);
  } finally {
    screen.close();
  }
});

it("refuses port 0 and 65536", () => {
  allowLocalPort.mockClear();
  native.loadUrl.mockClear();
  const screen = open("http://localhost:5173");
  try {
    for (const value of ["0", "65536", "65536/a", "localhost:0", "http://localhost:65536"]) {
      alert.mockClear();
      act(() => screen.bar().onSubmit(value));
      expect(alert, value).toHaveBeenCalledOnce();
    }
    expect(native.loadUrl).not.toHaveBeenCalled();
    expect(allowLocalPort).not.toHaveBeenCalled();
  } finally {
    screen.close();
  }
});

it("does not allow an address the page put in the bar and the person only sent again", () => {
  allowLocalPort.mockClear();
  const screen = open("http://localhost:5173");
  try {
    act(() => {
      screen.page().onBlocked(22);
      screen.page().onLoadError(failure("http://localhost:22/", { cause: "blocked" }));
    });
    act(() => screen.bar().onSubmit(screen.bar().url));
    expect(allowLocalPort).not.toHaveBeenCalled();
  } finally {
    screen.close();
  }
});

it("shares the address shown, stops a load, and goes forward", () => {
  share.mockClear();
  const screen = open("http://localhost:5173");
  try {
    screen.navigate("http://localhost:5173/admin", {
      loading: true,
      progress: 0.4,
      canGoForward: true,
    });
    expect(screen.bar()).toMatchObject({ loading: true, progress: 0.4, canGoForward: true });
    act(() => screen.bar().onShare!());
    expect(share).toHaveBeenLastCalledWith({ url: "http://localhost:5173/admin" });
    act(() => screen.bar().onStop!());
    expect(native.stopLoading).toHaveBeenCalledOnce();
    act(() => screen.bar().onForward());
    expect(native.goForward).toHaveBeenCalledOnce();
  } finally {
    screen.close();
  }
});

it("keeps the error cover through a retry until the page loads well", () => {
  reload.mockClear();
  const screen = open("http://localhost:5173");
  try {
    act(() => {
      screen.page().onAccess(false);
      screen.page().onLoadError(failure("http://localhost:5173/", {}));
    });
    expect(screen.text()).toContain("Not connected to the environment");
    screen.press("Try again");
    expect(reload).toHaveBeenCalledOnce();
    // The tunnel answers and the load starts, and the words stay as they were.
    act(() => screen.page().onAccess(true));
    screen.navigate("http://localhost:5173/", { loading: true });
    expect(screen.text()).toContain("Not connected to the environment");
    // A new failure changes the words in place.
    act(() => screen.page().onLoadError(failure("http://localhost:5173/", { cause: "port" })));
    expect(screen.text()).toContain("Nothing is listening on port 5173");
    act(() => screen.bar().onReload());
    screen.navigate("http://localhost:5173/", { loading: true });
    screen.navigate("http://localhost:5173/", { finished: true });
    expect(screen.text()).toBe("");
  } finally {
    screen.close();
  }
});

it("uncovers a page that shows but never stops loading, soon or when it is stopped", () => {
  vi.useFakeTimers();
  const screen = open("http://localhost:5173");
  const url = "http://localhost:5173/";
  const fail = () =>
    act(() => screen.page().onLoadError(failure("http://localhost:5173/", { cause: "port" })));
  try {
    fail();
    screen.navigate(url, { loading: true, committed: false });
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.text()).toContain("Nothing is listening");
    screen.navigate(url, { loading: true, committed: true });
    act(() => void vi.advanceTimersByTime(2_000));
    screen.navigate(url, { loading: true, committed: true, progress: 0.9 });
    expect(screen.text()).toContain("Nothing is listening");
    act(() => void vi.advanceTimersByTime(1_000));
    expect(screen.text()).toBe("");
    fail();
    screen.navigate(url, { loading: true, committed: true });
    screen.navigate(url, { loading: false, committed: true });
    expect(screen.text()).toBe("");
  } finally {
    screen.close();
    vi.useRealTimers();
  }
});

it("keeps the refused port cover through a reload, and drops it for another failure", () => {
  const screen = open("http://localhost:8765");
  try {
    act(() => {
      screen.page().onBlocked(8765);
      screen.page().onLoadError(failure("http://localhost:8765/", { cause: "blocked" }));
    });
    act(() => screen.bar().onReload());
    screen.navigate("http://localhost:8765/", { loading: true });
    expect(screen.text()).toContain("Port 8765 isn't a listed server");
    act(() => screen.page().onLoadError(failure("http://localhost:8765/", { cause: "port" })));
    expect(screen.text()).toContain("Nothing is listening on port 8765");
    expect(screen.text()).not.toContain("port 8765.");
  } finally {
    screen.close();
  }
});

it("says a file cannot be opened and leaves the page", () => {
  alert.mockClear();
  const screen = open("http://localhost:5173");
  try {
    act(() =>
      screen.page().onLoadError(failure("http://localhost:5173/app.zip", { cause: "download" })),
    );
    expect(alert).toHaveBeenLastCalledWith("This file can't be opened here.");
    expect(screen.text()).toBe("");
    expect(screen.bar().url).toBe("http://localhost:5173/");
  } finally {
    screen.close();
  }
});

it("covers a page whose process keeps dying", () => {
  const screen = open("http://localhost:5173");
  try {
    act(() => screen.page().onLoadError(failure("http://localhost:5173/", { cause: "crashed" })));
    expect(screen.text()).toContain("Couldn't load this page");
    expect(screen.text()).toContain("The page stopped working.");
  } finally {
    screen.close();
  }
});
