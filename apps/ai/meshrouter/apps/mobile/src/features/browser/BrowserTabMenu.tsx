import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import {
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  FILL_PREVIEW_VIEWPORT,
  PREVIEW_VIEWPORT_MAX_DIMENSION,
  PREVIEW_VIEWPORT_MIN_DIMENSION,
  PREVIEW_ZOOM_LEVELS,
  type PreviewAdjustInput,
  type PreviewSessionSnapshot,
  type PreviewViewportSetting,
} from "@meshrouter/contracts/preview";
import {
  DESKTOP_VIEWPORTS,
  DEVICE_VIEWPORTS,
  parseViewportSize,
  rotatedViewport,
  viewportRow,
  viewportSizeKey,
  viewportSizeLabel,
} from "@meshrouter/client-runtime/preview/viewport-rows";
import { msg, useGT, useMessages } from "gt-react-native";

import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";

import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { browserTabUrl, loopbackUrlForDevice } from "./browserTabs";
import { allowLocalPort } from "./localServerAccess";
import { useOpenLocalPreview } from "./useOpenLocalPreview";

const APPEARANCES = [
  {
    id: "system",
    title: msg({ context: "appearance option, follow the system theme" })`System`,
  },
  { id: "light", title: msg({ context: "appearance option" })`Light` },
  { id: "dark", title: msg({ context: "appearance option" })`Dark` },
] as const;

export function BrowserTabMenu({
  environmentId,
  tab,
  streaming,
  onAnnotate,
  onPaste,
  onReleaseControl,
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: PreviewSessionSnapshot;
  readonly streaming: boolean;
  readonly onAnnotate?: () => void;
  readonly onPaste?: () => void;
  readonly onReleaseControl?: () => void;
}) {
  const openLocalPreview = useOpenLocalPreview();
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const adjust = useAtomCommand(previewEnvironment.adjust, "browser tab change");
  const resize = useAtomCommand(previewEnvironment.resize, "browser viewport change");
  const close = useAtomCommand(previewEnvironment.close, "browser tab close");
  const canClose = useAtomValue(previewEnvironment.close.permissionAtom(environmentId));
  const gt = useGT();
  const resolveMessage = useMessages();
  const target = { threadId: tab.threadId as PreviewAdjustInput["threadId"], tabId: tab.tabId };
  const colorScheme = tab.colorScheme ?? "system";
  const zoomFactor = tab.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR;
  const zoomIndex = PREVIEW_ZOOM_LEVELS.indexOf(zoomFactor);
  const zoomTo = (step: -1 | 1) =>
    PREVIEW_ZOOM_LEVELS[
      Math.min(Math.max((zoomIndex < 0 ? 7 : zoomIndex) + step, 0), PREVIEW_ZOOM_LEVELS.length - 1)
    ]!;
  const viewport = tab.viewport ?? FILL_PREVIEW_VIEWPORT;
  const viewportId = viewportRow(viewport);
  const sizes = [
    ...DESKTOP_VIEWPORTS.map((size) => ({ label: null, viewport: size })),
    ...DEVICE_VIEWPORTS,
  ].map(({ label, viewport: size }) => {
    const id = viewportSizeKey(size);
    const title = viewportSizeLabel(size);
    return { id, size, title: label ? `${resolveMessage(label)} · ${title}` : title };
  });

  const closeAction: MenuAction = {
    id: "close",
    title: gt`Close tab`,
    image: "xmark",
    attributes: { destructive: true, disabled: !canClose },
  };
  const deviceUrl = tunnelOff ? null : loopbackUrlForDevice(browserTabUrl(tab));
  // The device preview has its own webview and tunnel, so it doesn't wait for the stream.
  const openOnDevice: MenuAction[] = deviceUrl
    ? [{ id: "open-on-device", title: gt`Open on this device`, image: "iphone" }]
    : [];
  const actions: MenuAction[] = [
    ...openOnDevice,
    ...(onAnnotate ? [{ id: "annotate", title: gt`Annotate preview`, image: "pencil" }] : []),
    ...(onPaste
      ? [{ id: "paste", title: gt({ context: "verb" })`Paste`, image: "doc.on.clipboard" }]
      : []),
    ...(onReleaseControl
      ? [{ id: "release-control", title: gt`Release control`, image: "hand.raised" }]
      : []),
    { id: "hard-reload", title: gt`Hard reload`, image: "arrow.clockwise.circle" },
    {
      id: "appearance",
      title: gt`Appearance`,
      image: "circle.lefthalf.filled",
      subactions: APPEARANCES.map((option) => ({
        id: `appearance:${option.id}`,
        title: resolveMessage(option.title),
        state: option.id === colorScheme ? "on" : "off",
      })),
    },
    {
      id: "zoom",
      title: gt`Zoom (${{ percent: Math.round(zoomFactor * 100) }}%)`,
      image: "plus.magnifyingglass",
      subactions: [
        { id: "zoom:in", title: gt`Zoom in`, image: "plus.magnifyingglass" },
        { id: "zoom:out", title: gt`Zoom out`, image: "minus.magnifyingglass" },
        { id: "zoom:reset", title: gt`Actual size`, image: "1.magnifyingglass" },
      ],
    },
    {
      id: "viewport",
      title: gt`Viewport`,
      image: "rectangle.and.arrow.up.right.and.arrow.down.left",
      subactions: [
        {
          id: "viewport:fill",
          title: gt`Fit to screen`,
          state: viewportId === "fill" ? "on" : "off",
        },
        ...sizes.map(({ id, title }): MenuAction => ({
          id: `viewport:${id}`,
          title,
          state: id === viewportId ? "on" : "off",
        })),
        {
          id: "viewport:custom",
          title: gt`Custom size…`,
          subtitle:
            viewportId === "custom" && viewport._tag !== "fill"
              ? viewportSizeLabel(viewport)
              : undefined,
          state: viewportId === "custom" ? "on" : "off",
        },
        {
          id: "viewport:rotate",
          title: gt({ context: "verb, swaps width and height" })`Rotate`,
          image: "arrow.triangle.2.circlepath",
          attributes: { disabled: viewport._tag === "fill" },
        },
      ],
    },
    {
      id: "site-data",
      title: gt`Site data`,
      image: "trash",
      subactions: [
        { id: "clear:cookies", title: gt`Clear cookies`, attributes: { destructive: true } },
        { id: "clear:cache", title: gt`Clear cache`, attributes: { destructive: true } },
      ],
    },
    closeAction,
  ];

  const run = async (change: Omit<PreviewAdjustInput, "threadId" | "tabId">) => {
    const result = await adjust({ environmentId, input: { ...target, ...change } });
    if (result._tag === "Failure")
      Dialog.alert(resolveMessage(msg("Could not change this browser tab")));
  };

  const resizeTo = async (next: PreviewViewportSetting) => {
    const result = await resize({ environmentId, input: { ...target, viewport: next } });
    if (result._tag === "Failure")
      Dialog.alert(resolveMessage(msg("Could not change the viewport")));
  };
  const askSize = () =>
    void Dialog.prompt({
      title: gt`Custom size`,
      message: gt`Width and height in pixels, such as 1200 × 800.`,
      initialValue: viewport._tag === "fill" ? "" : viewportSizeLabel(viewport),
      confirmText: gt({ context: "verb, uses the typed page size" })`Apply`,
      onConfirm: (text) => {
        const size = parseViewportSize(text);
        if (size) void resizeTo(size);
        else
          Dialog.alert(
            gt`This size does not work`,
            gt`Use a width and height from ${{ min: PREVIEW_VIEWPORT_MIN_DIMENSION }} to ${{ max: PREVIEW_VIEWPORT_MAX_DIMENSION }} pixels, and no more than 3840 × 2160 in total.`,
          );
      },
    });

  const onAction = (id: string) => {
    if (id === "close") {
      void close({ environmentId, input: target }).then((result) => {
        if (result._tag === "Failure")
          Dialog.alert(resolveMessage(msg("Could not close this browser tab")));
      });
      return;
    }
    if (id === "open-on-device" && deviceUrl) {
      // Choosing the tab here is the person's say-so for its port.
      const { port, protocol } = new URL(deviceUrl);
      allowLocalPort(environmentId, Number(port || (protocol === "https:" ? 443 : 80)));
      return openLocalPreview({ environmentId, threadId: tab.threadId }, deviceUrl);
    }
    if (id === "annotate") return onAnnotate?.();
    if (id === "paste") return onPaste?.();
    if (id === "release-control") return onReleaseControl?.();
    if (id === "hard-reload") return void run({ hardReload: true });
    if (id === "zoom:in") return void run({ zoomFactor: zoomTo(1) });
    if (id === "zoom:out") return void run({ zoomFactor: zoomTo(-1) });
    if (id === "zoom:reset") return void run({ zoomFactor: DEFAULT_PREVIEW_ZOOM_FACTOR });
    if (id === "clear:cookies") return void run({ clear: "cookies" });
    if (id === "clear:cache") return void run({ clear: "cache" });
    if (id.startsWith("appearance:")) {
      const option = APPEARANCES.find((candidate) => `appearance:${candidate.id}` === id);
      if (option) void run({ colorScheme: option.id });
      return;
    }
    if (id.startsWith("viewport:")) {
      const choice = id.slice("viewport:".length);
      if (choice === "fill") return void resizeTo(FILL_PREVIEW_VIEWPORT);
      if (choice === "custom") return askSize();
      if (choice === "rotate")
        return viewport._tag === "fill" ? undefined : void resizeTo(rotatedViewport(viewport));
      const size = sizes.find((candidate) => candidate.id === choice)?.size;
      if (size) void resizeTo(size);
    }
  };

  return (
    <Menu
      // Remount when streaming changes, so an open menu never keeps offering
      // the other state's actions.
      key={streaming ? "streaming" : "idle"}
      accessible
      accessibilityLabel={gt`Browser tab options`}
      accessibilityRole="button"
      actions={streaming ? actions : [...openOnDevice, closeAction]}
      onPressAction={({ nativeEvent }) => onAction(nativeEvent.event)}
    >
      <ControlPill icon="ellipsis" accessibilityLabel={gt`Browser tab options`} />
    </Menu>
  );
}
