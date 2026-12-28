import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { AnnotationMark } from "./annotationMarks.ts";
import { createBrowserAnnotationLink } from "./browserAnnotation.ts";
import { createPageMarks, markRect, type PageMarksEvents, shownMark } from "./pageMarks.ts";
import type { PreviewStreamInput } from "./serverBrowserStream.ts";

const BOX = { x: 10, y: 100, width: 50, height: 20 };
const MARK: AnnotationMark = {
  kind: "box",
  color: "#ef4444",
  width: 4,
  path: "M 10 100 H 60 V 120 H 10 Z",
  points: [
    { x: 10, y: 100 },
    { x: 60, y: 120 },
  ],
  bounds: BOX,
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Marks on a 400 × 300 page whose one element sits `scroll` pixels higher than at first. */
function markedPage(page: {
  scroll: number;
  document: string;
  closed: boolean;
  gone?: boolean;
  /** The pane the element scrolls in. */
  clip?: { x: number; y: number; width: number; height: number };
}) {
  const link = createBrowserAnnotationLink();
  const answer = (input: PreviewStreamInput) => {
    if (input.type !== "inspect") return true;
    const box = page.gone ? null : { ...BOX, y: BOX.y - page.scroll, clip: page.clip };
    const { document } = page;
    const value =
      input.what === "anchor"
        ? { document, box, closed: page.closed }
        : input.what === "pick"
          ? { document, tag: "button", selector: "#save", box }
          : {
              document,
              width: 400,
              height: 300,
              boxes: Object.fromEntries((input.anchors ?? []).map((id) => [id, box])),
            };
    queueMicrotask(() => link.answered({ id: input.id, value }));
    return true;
  };
  link.resized({ width: 400, height: 300 });
  link.connect(answer);
  const marks = createPageMarks();
  const cleared: string[] = [];
  const events: PageMarksEvents = {
    pageUrl: () => "http://127.0.0.1:4000/",
    onCleared: (reason, hadMarks) => cleared.push(`${reason}${hadMarks ? "" : " (none)"}`),
  };
  const stop = marks.start(link, events);
  const draw = async (id: string) => {
    marks.hang(id, { x: 10, y: 100 });
    await vi.advanceTimersByTimeAsync(0);
    marks.add({ id, mark: MARK });
  };
  const settle = async () => {
    link.changed();
    await vi.advanceTimersByTimeAsync(1_000);
  };
  const tops = () => marks.state().marks.map((mark) => markRect(marks.state(), mark).y);
  const shown = () => marks.state().marks.map((mark) => shownMark(marks.state(), mark));
  return { link, answer, marks, cleared, events, stop, draw, settle, tops, shown };
}

const pageState = () => ({ scroll: 0, document: "one", closed: false });

it("moves marks with the page, and undo brings one back where the page is now", async () => {
  const page = pageState();
  const { marks, draw, settle, tops, cleared } = markedPage(page);
  await draw("a");
  await draw("b");
  await settle();
  marks.undo();
  page.scroll = 60;
  await settle();
  expect(tops()).toEqual([40]);
  marks.redo();
  expect(tops()).toEqual([40, 40]);
  expect(cleared).toEqual([]);
});

it("keeps marks and undo while the stream is down", async () => {
  const page = pageState();
  const { link, answer, marks, draw, settle, tops, cleared } = markedPage(page);
  await draw("a");
  await settle();
  link.connect(null);
  await settle();
  expect(marks.state()).toMatchObject({ supported: true, canUndo: true });
  page.scroll = 30;
  link.connect(answer);
  await settle();
  expect(tops()).toEqual([70]);
  expect(cleared).toEqual([]);
});

it("clears marks once another document shows", async () => {
  const page = pageState();
  const { marks, draw, settle, cleared } = markedPage(page);
  await draw("a");
  await settle();
  page.document = "two";
  await settle();
  expect(marks.state()).toMatchObject({ marks: [], canUndo: false });
  expect(cleared).toEqual(["page-changed"]);
});

it("clears the marks of the page before a reload nobody saw, and keeps the new one", async () => {
  const page = pageState();
  const { marks, draw, settle, cleared } = markedPage(page);
  await draw("a");
  await settle();
  page.document = "two";
  await draw("b");
  expect(marks.state().marks.map(({ id }) => id)).toEqual(["b"]);
  expect(cleared).toEqual(["page-changed"]);
  await settle();
  marks.undo();
  expect(marks.state()).toMatchObject({ marks: [], canUndo: false, canRedo: true });
  expect(cleared).toHaveLength(1);
});

it("shows no more of a mark than its pane does, and all of it once that scrolls back", async () => {
  const pane = { x: 0, y: 90, width: 200, height: 60 };
  const page = { ...pageState(), clip: pane };
  const { marks, draw, settle, shown, cleared } = markedPage(page);
  await marks.pick("element", { x: 20, y: 110 });
  await draw("drawing");
  expect(shown()).toEqual([
    { rect: BOX, cut: null },
    { rect: BOX, cut: pane },
  ]);
  page.scroll = 25;
  await settle();
  expect(shown()).toEqual([
    { rect: { ...BOX, y: 90, height: 5 }, cut: null },
    { rect: { ...BOX, y: 75 }, cut: pane },
  ]);
  page.scroll = 30;
  await settle();
  expect(shown()).toEqual([null, null]);
  page.scroll = 0;
  await settle();
  expect(shown()).toMatchObject([{ rect: BOX }, { rect: BOX }]);
  expect(cleared).toEqual([]);
});

it("keeps marks while no view shows the page, and places them again in the next one", async () => {
  const page = pageState();
  const { marks, draw, settle, tops, cleared, events, stop } = markedPage(page);
  await draw("a");
  await settle();
  stop();
  page.scroll = 40;
  const next = createBrowserAnnotationLink();
  marks.start(next, events);
  expect(marks.state()).toMatchObject({ supported: true, canUndo: true });
  next.resized({ width: 400, height: 300 });
  next.connect((input) => {
    if (input.type === "inspect") {
      const boxes = { a: { ...BOX, y: BOX.y - page.scroll } };
      const value = { document: page.document, width: 400, height: 300, boxes };
      queueMicrotask(() => next.answered({ id: input.id, value }));
    }
    return true;
  });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(tops()).toEqual([60]);
  expect(cleared).toEqual([]);
});

it("drops a mark whose element left, also from undo", async () => {
  const page: Parameters<typeof markedPage>[0] = pageState();
  const { marks, draw, settle, cleared } = markedPage(page);
  await draw("a");
  await settle();
  page.gone = true;
  await settle();
  marks.undo();
  marks.redo();
  expect(marks.state().marks).toEqual([]);
  expect(cleared).toEqual(["element-gone"]);
});

it("drops marks on another site's frame only when that frame is scrolled", async () => {
  const { marks, draw, settle, cleared } = markedPage({ ...pageState(), closed: true });
  await draw("a");
  await settle();
  marks.scrolledAt({ x: 300, y: 250 });
  expect(marks.state().marks).toHaveLength(1);
  marks.scrolledAt({ x: 20, y: 110 });
  expect(marks.state().marks).toEqual([]);
  expect(cleared).toEqual(["frame-scrolled"]);
});

it("picks an element once", async () => {
  const { marks } = markedPage(pageState());
  expect(await marks.pick("a", { x: 20, y: 110 })).toBe("a");
  expect(await marks.pick("b", { x: 21, y: 111 })).toBe("a");
  expect(marks.state().marks).toHaveLength(1);
});
