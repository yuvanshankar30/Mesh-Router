import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { fakeTimers, render } from "../../../test/render";
import { TimelineHoldover } from "./TimelineHoldover";

const pictures = () => [...document.querySelectorAll<HTMLElement>("[data-timeline-holdover] > *")];

const onOpen = vi.fn();

function Chat({ chat, rows }: { chat: string; rows: "ready" | "waiting" | "none" }) {
  return (
    <div className="relative flex h-60 w-80 flex-col">
      <TimelineHoldover threadKey={chat} rows={rows}>
        <div data-assistant-citation-viewport="true" className="relative h-full min-h-0">
          <div className="messages-timeline-scroll h-full overflow-y-auto">
            {rows === "ready"
              ? Array.from({ length: 12 }, (_, index) => (
                  <div key={index} data-timeline-row-id={`${chat}-${index}`} className="h-10">
                    <button type="button" id={`${chat}-open-${index}`} onClick={onOpen}>
                      {`${chat} row ${index}`}
                    </button>
                    <input type="radio" name="choice" defaultChecked={index === 6} />
                  </div>
                ))
              : null}
          </div>
        </div>
      </TimelineHoldover>
    </div>
  );
}

const renderChat = (chat: string, rows: "ready" | "waiting" | "none") =>
  render(<Chat chat={chat} rows={rows} />, { router: false /* no routes involved */ });

it("keeps a still picture of the old rows that nothing can reach", async () => {
  using _timers = fakeTimers();
  onOpen.mockClear();
  await using screen = await renderChat("old", "ready");
  const scroller = document.querySelector(".messages-timeline-scroll")!;
  scroller.scrollTop = 200;
  const row = screen.getByRole("button", { name: "old row 6" });
  const before = row.element().getBoundingClientRect();

  await screen.rerender(<Chat chat="new" rows="waiting" />);

  expect(pictures()).toHaveLength(1);
  const [picture] = pictures();
  const copy = [...picture!.querySelectorAll("button")].find(
    (button) => button.textContent === "old row 6",
  )!;
  expect(copy.getBoundingClientRect().top).toBeCloseTo(before.top, 0);
  expect(copy.getBoundingClientRect().left).toBeCloseTo(before.left, 0);
  // The live list, screen readers and lookups know nothing of the old rows.
  await expect.element(row).not.toBeInTheDocument();
  expect(document.querySelectorAll("[data-timeline-row-id]")).toHaveLength(0);
  expect(picture!.querySelectorAll("[id], [name]")).toHaveLength(0);
  expect(document.elementFromPoint(before.left + 2, before.top + 2)).not.toBe(copy);
  await userEvent.click(document.body, {
    position: { x: before.left + 2, y: before.top + 2 },
    force: true,
  });
  copy.focus();
  expect(document.activeElement).not.toBe(copy);
  await userEvent.keyboard("{Enter}");
  expect(onOpen).not.toHaveBeenCalled();
});

it("goes once the new rows show", async () => {
  using _timers = fakeTimers();
  await using screen = await renderChat("old", "ready");
  await screen.rerender(<Chat chat="new" rows="waiting" />);
  expect(pictures()).toHaveLength(1);

  await screen.rerender(<Chat chat="new" rows="ready" />);
  vi.advanceTimersToNextFrame();
  expect(pictures()).toHaveLength(0);
  await expect.element(page.getByText("new row 0")).toBeVisible();
});

it("goes after 300 ms without an answer, and at once for a chat without rows", async () => {
  using _timers = fakeTimers();
  await using screen = await renderChat("old", "ready");
  await screen.rerender(<Chat chat="slow" rows="waiting" />);
  vi.advanceTimersByTime(299);
  expect(pictures()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(pictures()).toHaveLength(0);

  await screen.rerender(<Chat chat="old" rows="ready" />);
  await screen.rerender(<Chat chat="empty" rows="waiting" />);
  expect(pictures()).toHaveLength(1);
  await screen.rerender(<Chat chat="empty" rows="none" />);
  expect(pictures()).toHaveLength(0);
});

it("keeps the picture through a second switch, with the whole time for the chat asked for last", async () => {
  using _timers = fakeTimers();
  await using screen = await renderChat("old", "ready");
  await screen.rerender(<Chat chat="passed" rows="waiting" />);
  vi.advanceTimersByTime(200);
  await screen.rerender(<Chat chat="wanted" rows="waiting" />);
  expect(pictures()).toHaveLength(1);
  expect(pictures()[0]!.textContent).toContain("old row 0");
  vi.advanceTimersByTime(299);
  expect(pictures()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(pictures()).toHaveLength(0);
});

it("takes no picture for loaded or empty chats, and never keeps two", async () => {
  using _timers = fakeTimers();
  await using screen = await renderChat("one", "ready");
  await screen.rerender(<Chat chat="loaded" rows="ready" />);
  expect(pictures()).toHaveLength(0);
  await screen.rerender(<Chat chat="draft" rows="none" />);
  expect(pictures()).toHaveLength(0);

  await screen.rerender(<Chat chat="one" rows="ready" />);
  for (const chat of ["two", "three", "four"]) {
    await screen.rerender(<Chat chat={chat} rows="waiting" />);
    expect(pictures().length).toBeLessThanOrEqual(1);
  }
  await screen.unmount();
  expect(pictures()).toHaveLength(0);
});
