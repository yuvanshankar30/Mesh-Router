import { OLD_KEY } from "@meshrouter/contracts/legacyNames";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../../test/render";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { canReloadNow, watchInput } from "./reloadSafety";
import { claimReload, fetchSiteBuildId, startSiteUpdates } from "./siteUpdate";

describe("fetchSiteBuildId", () => {
  const answer = (body: string, init?: ResponseInit) => async () => new Response(body, init);
  it.each([
    ["a build", answer('{"id":"0123456789abcdef"}'), "0123456789abcdef"],
    ["signed out", answer('{"error":"signed_out"}', { status: 401 }), null],
    ["the sign-in page", answer("<!doctype html><title>Sign in</title>"), null],
    ["no such file", answer('{"error":"not_found"}', { status: 404 }), null],
    ["another file", answer('{"id":7}'), null],
    ["offline", () => Promise.reject(new TypeError("Failed to fetch")), null],
  ])("%s", async (_name, request, expected) => {
    expect(await fetchSiteBuildId(request)).toBe(expected);
  });
});

it("reloads at most once for each build, and never without storage", () => {
  sessionStorage.clear();
  expect(claimReload("aaaaaaaaaaaaaaaa")).toBe(true);
  expect(claimReload("bbbbbbbbbbbbbbbb")).toBe(true);
  expect(claimReload("aaaaaaaaaaaaaaaa")).toBe(false);
  const blocked = () => {
    throw new DOMException("denied", "SecurityError");
  };
  expect(claimReload("cccccccccccccccc", blocked)).toBe(false);
});

describe("startSiteUpdates", () => {
  const oldId = "0000000000000000";
  const newId = "1111111111111111";
  const served = (path: string) =>
    new Response(
      path === "/" ? `<meta name="build-id" content="${newId}" />` : `{"id":"${newId}"}`,
    );
  const badGateway = () => new Response("<h1>502 Bad gateway</h1>", { status: 502 });

  it("asks seldom while a tab stays in front", async () => {
    sessionStorage.clear();
    using cleanup = new DisposableStack();
    cleanup.use(fakeTimers({ now: 0 }));
    document.head.insertAdjacentHTML("beforeend", `<meta name="build-id" content="${oldId}" />`);
    cleanup.defer(() => document.head.querySelector('meta[name="build-id"]')?.remove());
    // Not a real Response: reading one takes a turn that the fake clock does not give.
    const answer = { ok: true, json: async () => ({ id: oldId }) } as Response;
    const request = vi.fn(async () => answer);
    cleanup.defer(startSiteUpdates(mSource, request, vi.fn()));

    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(request).toHaveBeenCalledTimes(4);

    // Switching windows back and forth right after an answer asks nothing.
    for (let i = 0; i < 5; i++) {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(3_000);
    }
    expect(request).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(5);
  });

  it.each([
    ["the connection is gone", false, served],
    ["the site fails", true, badGateway],
    ["only the page fails", true, (path: string) => (path === "/" ? badGateway() : served(path))],
  ])("stays on the page while %s, and moves once it is back", async (_name, onLine, failing) => {
    sessionStorage.clear();
    using cleanup = new DisposableStack();
    cleanup.use(fakeTimers({ now: 0 }));
    document.head.insertAdjacentHTML("beforeend", `<meta name="build-id" content="${oldId}" />`);
    cleanup.defer(() => document.head.querySelector('meta[name="build-id"]')?.remove());
    const connection = cleanup.use(vi.spyOn(navigator, "onLine", "get").mockReturnValue(true));

    let answer = served;
    const request = vi.fn(async (path: RequestInfo | URL) => answer(String(path)));
    const reload = vi.fn();
    cleanup.defer(startSiteUpdates(mSource, request, reload));

    // The new version is seen while the person is busy.
    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(request).toHaveBeenCalledTimes(1);

    answer = failing;
    connection.mockReturnValue(onLine);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(reload).not.toHaveBeenCalled();

    answer = served;
    connection.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});

describe("canReloadNow", () => {
  let start = 0;
  // Each test starts long after the last one, whose input the module still remembers.
  const setup = () => {
    const clock = { now: (start += 1_000_000_000) };
    const cleanup = new DisposableStack();
    cleanup.use(vi.spyOn(Date, "now").mockImplementation(() => clock.now));
    cleanup.defer(watchInput());
    cleanup.defer(() => document.body.replaceChildren());
    return Object.assign(clock, { [Symbol.dispose]: () => cleanup.dispose() });
  };
  const add = (html: string) => {
    document.body.innerHTML = html;
    return document.body.firstElementChild as HTMLTextAreaElement;
  };
  const type = (field: HTMLTextAreaElement, text: string) => {
    field.value = text;
    field.dispatchEvent(
      new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText" }),
    );
  };

  it("waits until the person has stopped", () => {
    using clock = setup();
    expect(canReloadNow()).toBe(true);
    window.dispatchEvent(new Event("pointerdown"));
    expect(canReloadNow()).toBe(false);
    clock.now += 11_000;
    expect(canReloadNow()).toBe(true);
  });

  it("keeps a comment for as long as it is there, and a search for a while", () => {
    using clock = setup();
    const comment = add("<textarea></textarea>");
    type(comment, "Half a thought");
    clock.now += 60 * 60_000;
    expect(canReloadNow()).toBe(false);
    comment.value = "";
    expect(canReloadNow()).toBe(true);

    type(add("<input />"), "term");
    clock.now += 60_000;
    expect(canReloadNow()).toBe(false);
    clock.now += 10 * 60_000;
    expect(canReloadNow()).toBe(true);
  });

  it("waits for as long as an embedded page the person used is there", async () => {
    using clock = setup();
    document.body.innerHTML = "<iframe></iframe><iframe></iframe><button>Elsewhere</button>";
    const [first, second] = Array.from(document.querySelectorAll("iframe"));
    const button = document.querySelector("button");
    expect(canReloadNow()).toBe(true);

    await userEvent.click(first!);
    await userEvent.click(second!);
    await userEvent.click(button!);
    expect(document.activeElement).toBe(button);
    clock.now += 11_000;
    expect(canReloadNow()).toBe(false);
    first!.remove();
    expect(canReloadNow()).toBe(false);
    second!.remove();
    expect(canReloadNow()).toBe(true);
  });

  it("waits for an open dialog, but not for a notice", () => {
    using _clock = setup();
    add('<div role="dialog">Rename</div>');
    expect(canReloadNow()).toBe(false);
    add('<div data-slot="toast-viewport"><div role="dialog">A new version is ready</div></div>');
    expect(canReloadNow()).toBe(true);
  });

  it("waits for a file that is still being saved", () => {
    using _clock = setup();
    const unsaved = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", unsaved);
    expect(canReloadNow()).toBe(false);
    window.removeEventListener("beforeunload", unsaved);
    expect(canReloadNow()).toBe(true);
  });

  it("saves the draft first, and waits for an attachment only this page has", () => {
    using _clock = setup();
    const store = useComposerDraftStore.getState();
    const target = DraftId.make("draft-live-update");
    store.setPrompt(target, "Not sent yet");
    expect(canReloadNow()).toBe(true);
    expect(localStorage.getItem(`${OLD_KEY}:composer-drafts:v1`)).toContain("Not sent yet");

    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    store.addFiles(target, [
      { type: "file", id: "f", name: file.name, mimeType: file.type, sizeBytes: file.size, file },
    ]);
    expect(canReloadNow()).toBe(false);
    store.clearComposerContent(target);
    expect(canReloadNow()).toBe(true);
  });
});
