import { Component, createRef, type ReactNode } from "react";

/** How long the old picture may stay for a chat whose rows do not come. */
const HOLD_MS = 300;

const VIEWPORT = "[data-assistant-citation-viewport]";
const ROW = "[data-timeline-row-id]";

// What code looks timeline elements up by, and what an attached copy would act on again: a named
// radio unchecks its original, a frame or a player loads.
const DROPPED_ATTRIBUTES = [
  "id",
  "name",
  "src",
  "srcdoc",
  "autoplay",
  "data-timeline-row-id",
  "data-timeline-root",
  "data-timeline-loading",
  "data-workspace-focus-default",
  "data-assistant-citation-viewport",
  "data-assistant-citation-source",
  "data-thread-find-key",
  "data-thread-find-highlights",
  "data-thread-find-visual",
];

interface TimelineHoldoverProps {
  readonly threadKey: string | null;
  /** `waiting` until it is known whether the chat has rows. */
  readonly rows: "ready" | "waiting" | "none";
  readonly children: ReactNode;
}

interface Picture {
  readonly element: HTMLElement;
  /** Set once it is attached: a detached element keeps no scroll position. */
  readonly scrolls: ReadonlyArray<readonly [Element, number, number]>;
}

function takePicture(viewport: HTMLElement, area: HTMLElement): Picture | null {
  if (viewport.clientHeight === 0) return null;
  const element = viewport.cloneNode(true) as HTMLElement;
  const copies = [element, ...element.querySelectorAll("*")];
  const scrolls: Array<readonly [Element, number, number]> = [];
  [viewport, ...viewport.querySelectorAll("*")].forEach((original, index) => {
    const copy = copies[index]!;
    if (original.scrollTop !== 0 || original.scrollLeft !== 0) {
      scrolls.push([copy, original.scrollTop, original.scrollLeft]);
    }
    // An image keeps its source: it is already loaded.
    for (const name of DROPPED_ATTRIBUTES) {
      if (name !== "src" || copy.tagName !== "IMG") copy.removeAttribute(name);
    }
  });
  const bounds = viewport.getBoundingClientRect();
  const areaBounds = area.getBoundingClientRect();
  Object.assign(element.style, {
    position: "absolute",
    left: `${bounds.left - areaBounds.left}px`,
    top: `${bounds.top - areaBounds.top}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
  });
  // The next chat may keep other room beside its lane; the picture keeps its own.
  const styles = getComputedStyle(viewport);
  for (const side of ["--chat-lane-inset-start", "--chat-lane-inset-end"]) {
    element.style.setProperty(side, styles.getPropertyValue(side));
  }
  return { element, scrolls };
}

function showsRow(area: HTMLElement): boolean {
  const viewport = area.querySelector(VIEWPORT);
  if (!viewport) return false;
  const { top, bottom } = viewport.getBoundingClientRect();
  return [...viewport.querySelectorAll(ROW)].some((row) => {
    const bounds = row.getBoundingClientRect();
    return (
      bounds.height > 0 &&
      bounds.bottom > top &&
      bounds.top < bottom &&
      row.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  });
}

/**
 * Keeps a still picture of the last chat's rows over the timeline while the next chat's rows are
 * on their way, so a switch goes from one chat to the other without an empty page. Only a
 * picture: it takes no click, key or focus, and the live list never holds another chat's rows.
 */
export class TimelineHoldover extends Component<TimelineHoldoverProps> {
  private readonly frame = createRef<HTMLDivElement>();
  private release: (() => void) | null = null;
  /** While a picture shows: gives it the whole time again, for the chat asked for next. */
  private extend: (() => void) | null = null;

  override getSnapshotBeforeUpdate(previous: TimelineHoldoverProps): Picture | null {
    if (previous.threadKey === this.props.threadKey) return null;
    // Still on the way to a chat that has not come: the picture of the last one shown stays.
    if (this.extend && this.props.rows === "waiting") {
      this.extend();
      return null;
    }
    this.release?.();
    const area = this.frame.current?.parentElement;
    if (!area || previous.rows !== "ready" || this.props.rows !== "waiting") return null;
    const viewport = area.querySelector<HTMLElement>(VIEWPORT);
    return viewport && takePicture(viewport, area);
  }

  override componentDidUpdate(_props: TimelineHoldoverProps, _state: unknown, picture?: Picture) {
    if (picture) this.show(picture);
    else if (this.props.rows === "none") this.release?.();
  }

  override componentWillUnmount() {
    this.release?.();
  }

  private show({ element, scrolls }: Picture) {
    const frame = this.frame.current;
    const area = frame?.parentElement;
    const view = frame?.ownerDocument.defaultView;
    if (!frame || !area || !view) return;
    frame.append(element);
    for (const [copy, top, left] of scrolls) copy.scrollTo({ top, left, behavior: "instant" });
    const release = () => {
      view.clearTimeout(timer);
      view.cancelAnimationFrame(check);
      element.remove();
      this.release = null;
      this.extend = null;
    };
    const releaseOnceRowsShow = () => {
      if (this.props.rows === "ready" && showsRow(area)) release();
      else check = view.requestAnimationFrame(releaseOnceRowsShow);
    };
    let timer = view.setTimeout(release, HOLD_MS);
    let check = view.requestAnimationFrame(releaseOnceRowsShow);
    this.release = release;
    this.extend = () => {
      view.clearTimeout(timer);
      timer = view.setTimeout(release, HOLD_MS);
    };
  }

  override render() {
    return (
      <>
        {this.props.children}
        <div
          ref={this.frame}
          aria-hidden
          inert
          data-timeline-holdover
          className="pointer-events-none absolute inset-0 overflow-hidden bg-background empty:hidden **:transition-none! **:animate-none!"
        />
      </>
    );
  }
}
