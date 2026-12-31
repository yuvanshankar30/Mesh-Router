import {
  createBrowserAnnotationLink,
  type BrowserAnnotationLink,
} from "@meshrouter/client-runtime/preview/browser-annotation";
import { ELEMENT_COLOR } from "@meshrouter/client-runtime/preview/page-marks";
import type { PreviewStreamInput } from "@meshrouter/client-runtime/preview/server-browser-stream";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { type AnnotateMessage, createStreamMarks } from "./preview-stream-marks";
import { previewStreamDocument, VIEWER_BACKGROUND } from "./preview-stream-document";

const BOX = { x: 10, y: 20, width: 100, height: 30 };
let pageScale = 1;

// jsdom lays nothing out, so the page shows at its own size unless a test scales it.
beforeEach(() => {
  pageScale = 1;
  Object.assign(SVGElement.prototype, {
    getScreenCTM: () => ({ a: pageScale, inverse: () => ({ scale: 1 / pageScale }) }),
    setPointerCapture: () => undefined,
  });
  vi.stubGlobal(
    "DOMPoint",
    class {
      constructor(
        readonly x: number,
        readonly y: number,
      ) {}
      matrixTransform(matrix?: { readonly scale?: number }) {
        const scale = matrix?.scale ?? 1;
        return new DOMPoint(this.x * scale, this.y * scale);
      }
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function answer(link: BrowserAnnotationLink, input: PreviewStreamInput) {
  if (input.type !== "inspect") return true;
  const value =
    input.what === "pick"
      ? { tag: "button", id: "save", selector: "#save", box: BOX }
      : input.what === "anchor"
        ? { box: BOX, closed: false }
        : null;
  queueMicrotask(() => link.answered({ id: input.id, value }));
  return true;
}

function startMarks({ supported }: { readonly supported: boolean }) {
  const link = createBrowserAnnotationLink();
  link.resized({ width: 390, height: 600 });
  if (supported) link.connect((input) => answer(link, input));
  const messages: AnnotateMessage[] = [];
  const pan = vi.fn();
  const onRelease = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const marks = createStreamMarks({
    link,
    container,
    post: (message) => messages.push(message),
    pan,
    onRelease,
  });
  marks.command({ do: "start", pageUrl: "http://127.0.0.1:4000/" });
  const layer = container.querySelector("svg.marks")!;
  const pointer = (type: string, clientX: number, clientY: number) =>
    layer.dispatchEvent(
      new PointerEvent(type, { pointerId: 1, isPrimary: true, clientX, clientY, bubbles: true }),
    );
  const last = () => messages.findLast((message) => message.type === "marks");
  return { container, last, marks, messages, onRelease, pan, pointer };
}

it("marks the tapped element and scrolls the page on a drag", async () => {
  const { last, marks, onRelease, pan, pointer } = startMarks({ supported: true });
  expect(last()).toMatchObject({ supported: true, tool: "inspect", hasMarks: false });
  pointer("pointerdown", 20, 30);
  pointer("pointerup", 20, 30);
  await vi.waitFor(() =>
    expect(last()).toMatchObject({
      hasMarks: true,
      canUndo: true,
      selected: { label: "button#save", selector: "#save" },
    }),
  );
  expect(marks.holding()).toBe(true);

  pointer("pointerdown", 20, 300);
  pointer("pointermove", 20, 260);
  pointer("pointerup", 20, 260);
  expect(pan).toHaveBeenCalledWith(20, 260, 0, 40);

  marks.command({ do: "undo" });
  expect(last()).toMatchObject({ hasMarks: false, canRedo: true, selected: null });
  expect(marks.holding()).toBe(false);
  expect(onRelease).toHaveBeenCalledOnce();
});

it("keeps the page's size while a note waits for its text, and drops an empty note", () => {
  const { last, marks, messages, onRelease, pointer } = startMarks({ supported: true });
  marks.command({ do: "tool", tool: "text" });
  pointer("pointerdown", 40, 50);
  pointer("pointerup", 40, 50);
  const note = messages.find((message) => message.type === "note")!;
  expect(marks.holding()).toBe(true);
  marks.command({ do: "note", id: note.id, text: "  " });
  expect(marks.holding()).toBe(false);
  expect(onRelease).toHaveBeenCalledOnce();
  expect(last()).toMatchObject({ hasMarks: false, canUndo: false });
});

it("keeps an element's number badge at its page size when the page is shown smaller", async () => {
  pageScale = 0.5;
  const { container, last, pointer } = startMarks({ supported: true });
  pointer("pointerdown", 10, 15);
  pointer("pointerup", 10, 15);
  await vi.waitFor(() => expect(last()).toMatchObject({ hasMarks: true }));
  const badge = [...container.querySelectorAll("rect")].find(
    (rect) => rect.getAttribute("fill") === ELEMENT_COLOR && !rect.hasAttribute("stroke"),
  );
  expect(badge?.getAttribute("width")).toBe("20");
  expect(badge?.getAttribute("height")).toBe("20");
});

it("says that marks ended with the page view they were drawn in", () => {
  const { marks, messages } = startMarks({ supported: true });
  const again = { do: "start", pageUrl: "http://127.0.0.1:4000/", hadMarks: true } as const;
  marks.command(again);
  expect(messages.some((message) => message.type === "marksCleared")).toBe(false);
  marks.command({ do: "stop" });
  marks.command(again);
  expect(messages.at(-1)).toEqual({ type: "marksCleared", reason: "view-restarted" });
});

it("offers drawing but no Inspect on a server that cannot read the page", () => {
  const { container, last, marks, pointer } = startMarks({ supported: false });
  expect(last()).toMatchObject({ supported: false, tool: "draw" });
  marks.command({ do: "tool", tool: "box" });
  pointer("pointerdown", 40, 50);
  pointer("pointermove", 90, 90);
  pointer("pointerup", 90, 90);
  expect(last()).toMatchObject({ hasMarks: true });
  expect(container.querySelector("path")?.getAttribute("d")).toBe("M 40 50 H 90 V 90 H 40 Z");
  marks.command({ do: "stop" });
  expect(container.querySelector("svg")).toBeNull();
});

it("keeps drawn marks and document HTML intact when switching between light and dark themes", () => {
  const { container, last, marks, pointer } = startMarks({ supported: false });
  marks.command({ do: "tool", tool: "box" });
  pointer("pointerdown", 20, 30);
  pointer("pointermove", 80, 90);
  pointer("pointerup", 80, 90);
  expect(last()).toMatchObject({ hasMarks: true });
  const beforePath = container.querySelector("path")?.getAttribute("d");
  expect(beforePath).toBe("M 20 30 H 80 V 90 H 20 Z");

  // Switching theme updates --viewer-background in place without reloading the WebView document.
  const config = JSON.stringify({
    access: { url: "https://example.com/stream", token: "tok" },
    threadId: "t1",
    tabId: "tab1",
    interactive: true,
    background: "#ffffff",
    labels: {
      page: "Browser page",
      pageInput: "Browser page input",
      pictureInPictureNotReady: "Wait",
      pictureInPictureUnavailable: "Unavailable",
    },
  });
  const docBefore = previewStreamDocument(config, "/* script */", "stopped");
  document.body.style.setProperty(VIEWER_BACKGROUND, "#0f1115");
  document.body.style.setProperty(VIEWER_BACKGROUND, "#ffffff");
  const docAfter = previewStreamDocument(config, "/* script */", "stopped");

  expect(docAfter).toBe(docBefore);
  expect(document.body.style.getPropertyValue(VIEWER_BACKGROUND)).toBe("#ffffff");
  expect(container.querySelector("svg.marks")).not.toBeNull();
  expect(container.querySelector("path")?.getAttribute("d")).toBe(beforePath);
  expect(last()).toMatchObject({ hasMarks: true });
});
