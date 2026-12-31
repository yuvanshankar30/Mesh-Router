import { createBrowserAnnotationLink } from "@meshrouter/client-runtime/preview/browser-annotation";
import type { PreviewStreamInput } from "@meshrouter/client-runtime/preview/server-browser-stream";
import { createPageMarks } from "@meshrouter/client-runtime/preview/page-marks";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { PreviewChromeRow } from "~/components/preview/PreviewChromeRow";
import { toastManager } from "~/components/ui/toast";
import { createWorkspaceFocusController, workspaceAreaProps } from "~/lib/workspaceFocus";
import { render } from "../../test/render";
import { BrowserAnnotator, type BrowserAnnotatorEvents } from "./BrowserAnnotator";

const BUTTON = { x: 20, y: 40, width: 100, height: 30 };
const PICKED = {
  tag: "button",
  id: "save",
  classes: "primary",
  box: BUTTON,
  url: "http://127.0.0.1:4000/",
  title: "Shop",
  selector: "#save",
  text: "<img src=x onerror=alert(1)>",
  html: "<button>Save</button>",
  hidden: 0,
  styles: { color: "rgb(1, 2, 3)" },
  role: "button",
  name: "Save",
};

type Link = ReturnType<typeof createBrowserAnnotationLink>;

interface PageState {
  scroll: number;
  document: string;
  /** Set for another site's frame, which keeps its scrolling to itself. */
  closed?: boolean;
  onAsked?: (what: string) => void;
  /** The pane everything on the page scrolls in. */
  clip?: { x: number; y: number; width: number; height: number };
}

/** A page of 400 × 300 whose content sits `scroll` pixels higher than when it was marked. */
function streamedPage(state: PageState) {
  const link = createBrowserAnnotationLink();
  link.resized({ width: 400, height: 300 });
  link.connect(answerFor(link, state));
  return link;
}

const answerFor = (link: Link, state: PageState) => (input: PreviewStreamInput) => {
  if (input.type !== "inspect") return true;
  const box = { ...BUTTON, y: BUTTON.y - state.scroll, clip: state.clip };
  const reply = {
    hover: () => ({ ...PICKED, box }),
    anchor: () => ({ box, closed: state.closed === true }),
    pick: () => ({ ...PICKED, box }),
    page: () => ({
      document: state.document,
      url: PICKED.url,
      title: PICKED.title,
      width: 400,
      height: 300,
      boxes: Object.fromEntries((input.anchors ?? []).map((id) => [id, box])),
    }),
  };
  const value = input.what === "picture" ? null : reply[input.what]();
  state.onAsked?.(input.what);
  queueMicrotask(() => link.answered({ id: input.id, value }));
  return true;
};

function Surface({
  link,
  scale = 2,
  ...events
}: Partial<BrowserAnnotatorEvents> & { readonly link: Link; readonly scale?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageMarks] = useState(createPageMarks);
  return (
    <div
      data-server-browser-surface="tab"
      style={{ position: "relative", display: "flex", flexDirection: "column", width: 800 }}
    >
      <BrowserAnnotator
        pageUrl="http://127.0.0.1:4000/"
        pageTitle="Shop"
        onAttach={() => {}}
        onClose={() => {}}
        pageMarks={pageMarks}
        {...events}
        link={link}
        canvasRef={canvasRef}
        onHoldPageSize={() => {}}
        onPan={() => {}}
      />
      <canvas
        ref={canvasRef}
        width={400}
        height={300}
        style={{ width: 400 * scale, height: 300 * scale }}
      />
    </div>
  );
}

/** The page is shown at twice its size, so page (x, y) sits at overlay (2x, 2y). */
const pageLayer = (container: HTMLElement) =>
  container.querySelector<SVGSVGElement>("[data-browser-annotation] svg")!;
const markCount = (container: HTMLElement) =>
  pageLayer(container).querySelectorAll("g[transform]").length;
const press = async (container: HTMLElement, from: [number, number], to = from, scale = 2) => {
  const layer = pageLayer(container);
  const { left, top } = layer.getBoundingClientRect();
  // A synthetic pointer has no capture to give.
  layer.setPointerCapture = () => {};
  const fire = (type: string, [x, y]: [number, number], buttons: number) =>
    layer.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 5,
        pointerType: "pen",
        buttons,
        clientX: left + x * scale,
        clientY: top + y * scale,
      }),
    );
  fire("pointerdown", from, 1);
  fire("pointermove", [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], 1);
  fire("pointermove", to, 1);
  fire("pointerup", to, 0);
};

it("attaches picked elements, marks and notes where the scrolled page has them", async () => {
  const page = { scroll: 0, document: "a" };
  const link = streamedPage(page);
  const onAttach = vi.fn<BrowserAnnotatorEvents["onAttach"]>();
  await using screen = await render(<Surface link={link} onAttach={onAttach} />);
  await vi.waitFor(() => expect(pageLayer(screen.container)).not.toBeNull());

  await press(screen.container, [50, 50]);
  const card = screen.getByRole("dialog", { name: "Picked element" });
  await expect.element(card).toMatchTextContent("#save");
  // The page's words are shown as words.
  await expect.element(card).toMatchTextContent(PICKED.text);
  expect(card.element().querySelector("img")).toBeNull();

  await screen.getByRole("button", { name: "Box" }).click();
  await press(screen.container, [60, 100], [160, 150]);
  await screen.getByRole("button", { name: "Text note" }).click();
  await userEvent.click(pageLayer(screen.container), { position: { x: 500, y: 500 } });
  await userEvent.type(screen.getByRole("textbox", { name: "Text note" }), "Too wide{Enter}");

  page.scroll = 25;
  link.changed();
  await vi.waitFor(() =>
    expect(pageLayer(screen.container).querySelector("rect")!.getAttribute("y")).toBe("15"),
  );
  await screen.getByRole("button", { name: "Attach to chat" }).click();
  await vi.waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  const [annotation, image] = onAttach.mock.calls[0]!;
  expect(image?.type).toBe("image/jpeg");
  expect(annotation).toMatchObject({
    comment: "Too wide",
    pageTitle: "Shop",
    elements: [{ rect: { x: 20, y: 15 }, element: { selector: "#save", tagName: "button" } }],
    regions: [{ rect: { x: 60, y: 75, width: 100, height: 50 } }],
  });
  expect(annotation.elements[0]!.element.styles).toContain("accessible name: Save");
});

it("hides what its pane scrolled past, on the page and in the chat, until it is back", async () => {
  const page: PageState = {
    scroll: 0,
    document: "a",
    clip: { x: 0, y: 30, width: 400, height: 150 },
  };
  const link = streamedPage(page);
  const onAttach = vi.fn<BrowserAnnotatorEvents["onAttach"]>();
  await using screen = await render(<Surface link={link} onAttach={onAttach} />);
  await vi.waitFor(() => expect(pageLayer(screen.container)).not.toBeNull());
  await press(screen.container, [50, 50]);
  await screen.getByRole("button", { name: "Box" }).click();
  await press(screen.container, [60, 45], [160, 65]);
  const badge = screen.getByRole("button", { name: "Show element 1" });
  const scrollTo = (scroll: number) => {
    page.scroll = scroll;
    link.changed();
  };
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(1));
  scrollTo(100);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(0));
  expect(badge.query()).toBeNull();
  scrollTo(0);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(1));
  await expect.element(badge).toBeVisible();
  // The page shows at twice its size here, so the number badge is twice its page size.
  expect((badge.element() as HTMLElement).style.width).toBe("40px");
  scrollTo(100);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(0));
  await screen.getByRole("button", { name: "Attach to chat" }).click();
  await vi.waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  const [annotation] = onAttach.mock.calls[0]!;
  expect(annotation.regions).toEqual([]);
  expect(annotation.elements[0]!.element.styles).toContain("scrolled out of view");
});

it("keeps a large tap area and a small badge when the page is shown at half size", async () => {
  const page = { scroll: 0, document: "a" };
  const link = streamedPage(page);
  await using screen = await render(<Surface link={link} scale={0.5} />);
  await vi.waitFor(() => expect(pageLayer(screen.container)).not.toBeNull());
  await press(screen.container, [50, 50], [50, 50], 0.5);
  const badge = screen.getByRole("button", { name: "Show element 1" });
  await expect.element(badge).toBeVisible();
  const button = badge.element() as HTMLElement;
  expect(button.style.width).toBe("24px");
  expect(button.style.height).toBe("24px");
  const visual = button.querySelector("span") as HTMLElement;
  expect(visual.style.width).toBe("10px");
  expect(visual.style.height).toBe("10px");
});

it("has the marks and the half-written note again when the page view comes back", async () => {
  const pageMarks = createPageMarks();
  const page = { scroll: 0, document: "a" };
  {
    await using screen = await render(<Surface link={streamedPage(page)} pageMarks={pageMarks} />);
    await screen.getByRole("button", { name: "Box" }).click();
    await press(screen.container, [60, 100], [160, 150]);
    await screen.getByRole("button", { name: "Text note" }).click();
    await userEvent.click(pageLayer(screen.container), { position: { x: 500, y: 500 } });
    await userEvent.type(screen.getByRole("textbox", { name: "Text note" }), "Too w");
  }
  page.scroll = 25;
  await using screen = await render(<Surface link={streamedPage(page)} pageMarks={pageMarks} />);
  await vi.waitFor(() =>
    expect(pageLayer(screen.container).querySelector("g")!.getAttribute("transform")).toBe(
      "translate(0 -25)",
    ),
  );
  expect(markCount(screen.container)).toBe(2);
  expect(pageLayer(screen.container).textContent).toBe("Too w");
  await expect.element(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
});

it("clears marks with a word when the page changes, and undoes and redoes one", async () => {
  const added = vi.spyOn(toastManager, "add");
  const page = { scroll: 0, document: "a" };
  const link = streamedPage(page);
  await using screen = await render(<Surface link={link} />);
  await screen.getByRole("button", { name: "Draw" }).click();
  await press(screen.container, [60, 100], [160, 150]);
  const marks = () => markCount(screen.container);
  await vi.waitFor(() => expect(marks()).toBe(1));
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(marks()).toBe(0);
  await screen.getByRole("button", { name: "Redo" }).click();
  expect(marks()).toBe(1);

  link.changed();
  await vi.waitFor(async () => {
    page.document = "b";
    link.changed();
    expect(marks()).toBe(0);
  });
  expect(added).toHaveBeenCalledWith(
    expect.objectContaining({ title: "The page changed, so its marks were cleared." }),
  );
});

it("catches up when the page's first answer after a frame is still the old place", async () => {
  const page: PageState = { scroll: 0, document: "a" };
  const link = streamedPage(page);
  await using screen = await render(<Surface link={link} />);
  await vi.waitFor(() => expect(pageLayer(screen.container)).not.toBeNull());
  await press(screen.container, [50, 50]);
  const outlineTop = () => pageLayer(screen.container).querySelector("rect")?.getAttribute("y");
  await vi.waitFor(() => expect(outlineTop()).toBe("40"));
  // Only once the page has answered does it learn that it scrolled, and no frame follows.
  page.onAsked = (what) => {
    if (what === "page") page.scroll = 25;
  };
  link.changed();
  await vi.waitFor(() => expect(outlineTop()).toBe("15"));
});

it("keeps marks and their history through a dropped stream", async () => {
  const page: PageState = { scroll: 0, document: "a" };
  const link = streamedPage(page);
  await using screen = await render(<Surface link={link} />);
  await screen.getByRole("button", { name: "Draw" }).click();
  await press(screen.container, [60, 100], [160, 150]);
  await press(screen.container, [60, 200], [160, 250]);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(2));

  link.connect(null);
  await expect.element(screen.getByRole("button", { name: "Inspect element" })).toBeVisible();
  page.scroll = 25;
  link.connect(answerFor(link, page));
  await vi.waitFor(() =>
    expect(pageLayer(screen.container).querySelector("g")!.getAttribute("transform")).toBe(
      "translate(0 -25)",
    ),
  );
  expect(markCount(screen.container)).toBe(2);
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(markCount(screen.container)).toBe(1);
});

it("clears a mark on another site's frame when that frame is scrolled, and no other", async () => {
  const page: PageState = { scroll: 0, document: "a", closed: true };
  const link = streamedPage(page);
  await using screen = await render(<Surface link={link} />);
  await screen.getByRole("button", { name: "Box" }).click();
  await press(screen.container, [30, 45], [80, 60]);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(1));
  page.closed = false;
  await press(screen.container, [200, 100], [250, 150]);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(2));
  const wheelAt = (x: number, y: number) => {
    const { left, top } = pageLayer(screen.container).getBoundingClientRect();
    pageLayer(screen.container).dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, clientX: left + x * 2, clientY: top + y * 2 }),
    );
  };
  wheelAt(300, 200);
  expect(markCount(screen.container)).toBe(2);
  wheelAt(50, 50);
  await vi.waitFor(() => expect(markCount(screen.container)).toBe(1));
});

it("closes an element card, then leaves, with Escape", async () => {
  const focus = createWorkspaceFocusController(document);
  const onClose = vi.fn();
  const noop = () => {};
  try {
    await using screen = await render(
      <div {...workspaceAreaProps("panel", 1)}>
        <PreviewChromeRow
          url="http://127.0.0.1:4000/"
          loading={false}
          canGoBack={false}
          canGoForward={false}
          refreshDisabled={false}
          urlInputRef={{ current: null }}
          onBack={noop}
          onForward={noop}
          onRefresh={noop}
          onStopLoading={noop}
          onSubmit={noop}
          onPickElement={noop}
          pickActive
        />
        <Surface link={streamedPage({ scroll: 0, document: "a" })} onClose={onClose} />
      </div>,
    );
    // Escape closes an open element card first, and the marks stay.
    await vi.waitFor(() => expect(pageLayer(screen.container)).not.toBeNull());
    await press(screen.container, [50, 50]);
    const card = screen.getByRole("dialog", { name: "Picked element" });
    await expect.element(card).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(card).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Box" }).click();
    await press(screen.container, [60, 100], [160, 150]);
    await screen.getByRole("button", { name: "Clear marks" }).click();
    const bar = screen.getByRole("toolbar", { name: "Annotation tools" });
    await vi.waitFor(() => expect(document.activeElement).toBe(bar.element()));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    focus.dispose();
  }
});

it("still draws, without Inspect, when the server is too old to read the page", async () => {
  const link = createBrowserAnnotationLink();
  link.resized({ width: 400, height: 300 });
  const onAttach = vi.fn<BrowserAnnotatorEvents["onAttach"]>();
  await using screen = await render(<Surface link={link} onAttach={onAttach} />);
  await vi.waitFor(() => expect(pageLayer(screen.container)).not.toBeNull());
  expect(screen.getByRole("button", { name: "Inspect element" }).query()).toBeNull();
  await press(screen.container, [60, 100], [160, 150]);
  await screen.getByRole("button", { name: "Attach to chat" }).click();
  await vi.waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  expect(onAttach.mock.calls[0]![0].strokes).toHaveLength(1);
  expect(onAttach.mock.calls[0]![1]).not.toBeNull();
});
