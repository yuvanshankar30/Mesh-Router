import { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { selectThreadPanelOpen } from "../../rightPanelStore";
import {
  createChatCanvasStore,
  resolveCardLaneAnchor,
  resolveChatCanvasModel,
  type ChatCanvasMeasurements,
} from "./canvasStore";

const threadRef = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
};
const measurements = (width: number, height = 900): ChatCanvasMeasurements => ({
  width,
  height,
  padding: 48,
  maxChatWidth: 768,
  maxHtmlPreviewWidth: 768,
  minChatWidth: 640,
  detailsCardWidth: 308,
  composerHeight: 180,
  timelineGutter: 0,
  findBar: null,
});

describe("chat canvas model", () => {
  it("opens a new chat with the details panel beside it, at full height, in a 1440 px window", () => {
    const open = selectThreadPanelOpen({}, threadRef, "inline");
    expect(open).toBe(true);
    // The window less the 256 px chat list and the 52 px header.
    const model = resolveChatCanvasModel({
      measurements: measurements(1184, 848),
      threadRef,
      preview: null,
      detailsCardInlineOpen: open,
    });
    expect(model.detailsCardPlacement).toMatchObject({ x: 876, y: 0, width: 308, height: 848 });
  });

  it("shows the details card inline only where the canvas fits it beside the chat", () => {
    const resolve = (width: number, narrowestWidth = width) =>
      resolveChatCanvasModel({
        measurements: { ...measurements(width), narrowestWidth },
        threadRef,
        preview: null,
        detailsCardInlineOpen: true,
      }).detailsCardMode;
    expect(resolve(1400)).toBe("inline");
    expect(resolve(900)).toBe("popover");
    expect(resolve(1400, 900)).toBe("popover");
  });

  it("gives a closed card the presentation it opens in beside a dragged preview", () => {
    const resolve = (detailsCardInlineOpen: boolean) =>
      resolveChatCanvasModel({
        measurements: measurements(1100, 300),
        threadRef,
        preview: {
          key: "browser:one",
          width: 320,
          position: { x: 760, y: 150 },
          source: { width: 1600, height: 1000 },
        },
        detailsCardInlineOpen,
      });
    expect(resolve(true).detailsCardMode).toBe("popover");
    expect(resolve(false).detailsCardMode).toBe("popover");
  });

  describe("while a panel transition hides the open card", () => {
    // Comfortable chat width; the panel fits beside the chat from 1028 px.
    const settled = (width: number, maxChatWidth = 736): ChatCanvasMeasurements => ({
      ...measurements(width),
      maxChatWidth,
      maxHtmlPreviewWidth: 1152,
    });
    const transitioning = (
      previous: ChatCanvasMeasurements,
      endWidth: number,
      width = previous.width,
    ): ChatCanvasMeasurements => ({
      ...previous,
      width,
      narrowestWidth: Math.min(previous.narrowestWidth ?? previous.width, endWidth),
      transition: { from: resolveCardLaneAnchor(previous), endWidth },
    });
    const resolve = (canvas: ChatCanvasMeasurements) => {
      const model = resolveChatCanvasModel({
        measurements: canvas,
        threadRef,
        preview: null,
        detailsCardInlineOpen: true,
      });
      // The inset the browser computes from the live width, here the measured one.
      const liveInsetEnd: number = new Function(
        "max",
        "min",
        "clamp",
        `return ${model.chatLaneInsetEnd.replaceAll("100%", String(canvas.width)).replaceAll("px", "")}`,
      )(Math.max, Math.min, (low: number, value: number, high: number) =>
        Math.min(high, Math.max(low, value)),
      );
      return { chat: model.layout.chat, htmlPreview: model.layout.htmlPreview, liveInsetEnd };
    };

    it("matches the settled layout at both ends and lays out for the live width between", () => {
      for (const maxChatWidth of [736, 1152]) {
        for (const [from, to] of [
          [1100, 996],
          [996, 1100],
          [1116, 576],
          [576, 1116],
          [1450, 910],
          [1116, 860],
          [944, 1200],
        ] as const) {
          const start = settled(from, maxChatWidth);
          for (const end of [from, to]) {
            const { chat, htmlPreview } = resolve(settled(end, maxChatWidth));
            expect(resolve(transitioning(start, to, end))).toMatchObject({ chat, htmlPreview });
          }
          const low = Math.min(from, to);
          const frames = Array.from(
            { length: Math.floor(Math.abs(to - from) / 4) + 1 },
            (_, step) => resolve(transitioning(start, to, low + step * 4)),
          );
          for (const frame of frames) {
            expect(frame.liveInsetEnd).toBeCloseTo(frame.chat.insetEnd, 6);
          }
          // Neither the chat nor a wider HTML preview doubles back on the way.
          for (const value of [
            (frame: (typeof frames)[number]) => frame.chat.left,
            (frame: (typeof frames)[number]) => frame.chat.width,
            (frame: (typeof frames)[number]) => frame.htmlPreview.width,
          ]) {
            const steps = frames
              .slice(1)
              .map((frame, index) => value(frame) - value(frames[index]!));
            expect(
              steps.every((step) => step >= -1e-6) || steps.every((step) => step <= 1e-6),
              `${maxChatWidth} px chat, ${from} to ${to}`,
            ).toBe(true);
          }
        }
      }
    });

    it("keeps the chat still while the panel slides past it", () => {
      const opening = transitioning(settled(1116), 576, 936);
      expect(resolve(opening).chat).toEqual({ left: 48, width: 728, insetStart: 0, insetEnd: 112 });
    });

    it("carries on from the interrupted frame when a transition is replaced", () => {
      for (const [from, to, interruptedAt] of [
        [1116, 576, 936],
        [576, 1116, 936],
        [1100, 996, 1040],
        [996, 1100, 1040],
      ] as const) {
        const interrupted = transitioning(settled(from), to, interruptedAt);
        const reversed = transitioning(interrupted, from);
        expect(resolve(reversed)).toEqual(resolve(interrupted));
        expect(resolve({ ...reversed, width: from })).toMatchObject({
          chat: resolve(settled(from)).chat,
        });
      }
    });
  });

  it("keeps state identity when a measurement repeats", () => {
    const store = createChatCanvasStore();
    store.getState().setMeasurements(measurements(1400), false);
    const before = store.getState();
    store.getState().setMeasurements(measurements(1400), false);
    expect(store.getState()).toBe(before);
    store.getState().setMeasurements({ ...measurements(1400), narrowestWidth: 900 }, false);
    expect(store.getState().measurements.narrowestWidth).toBe(900);
    expect(store.getState()).not.toBe(before);
  });
});
