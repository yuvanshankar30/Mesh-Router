import { scopeThreadRef } from "@meshrouter/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// Loaded here, as its first transform takes longer than a test may.
import "~/components/ChatView";
import "~/index.css";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { useRightPanelStore } from "../rightPanelStore";
import { installFakeEnvironment } from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

// No socket answers in this file, so the computer stays connecting and its list never arrives.
it("home shows the new chat's outline while the computer is still connecting", async () => {
  await page.viewport(1440, 900);
  using _environment = installFakeEnvironment([]);
  await using _app = await openApp("/");
  await vi.waitFor(() => expect(document.querySelector("[data-home-frame]")).not.toBeNull());

  const frame = document.querySelector<HTMLElement>("[data-home-frame]")!;
  const outline = frame.querySelector('[data-slot="composer-host"]')!.getBoundingClientRect();
  expect(outline.width).toBeGreaterThan(400);
  expect(outline.height).toBeGreaterThan(100);
  // A shape, not a message: nothing to read, nothing that moves.
  expect(frame.textContent).toBe("");
  expect(frame.getAttribute("aria-hidden")).toBe("true");
  expect(frame.querySelector('[data-slot="skeleton"], [data-slot="spinner"]')).toBeNull();
  await expect.element(page.getByText("What should we work on?")).not.toBeInTheDocument();
  await expect.element(page.getByText("No projects yet")).not.toBeInTheDocument();
});

it("keeps no room for the details card when the saved new chat has it closed", async () => {
  await page.viewport(1440, 900);
  const ref = scopeThreadRef(EnvironmentId.make("frame"), ThreadId.make("frame-draft"));
  const drafts = useComposerDraftStore.getState();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => {
    drafts.clearDraftThread(ref);
    useRightPanelStore.getState().removeThread(ref);
  });
  stack.use(installFakeEnvironment([]));
  const outlineLeft = async () => {
    await using _app = await openApp("/");
    await vi.waitFor(() => expect(document.querySelector("[data-home-frame]")).not.toBeNull());
    return document
      .querySelector('[data-home-frame] [data-slot="composer-host"]')!
      .getBoundingClientRect().left;
  };
  drafts.setLogicalProjectDraftThreadId(
    "frame-project",
    { environmentId: ref.environmentId, projectId: ProjectId.make("frame-project") },
    DraftId.make("frame-draft"),
    { threadId: ref.threadId },
  );
  const withCard = await outlineLeft();
  useRightPanelStore.getState().setThreadPanelOpen(ref, "inline", false);
  expect(await outlineLeft()).toBeGreaterThan(withCard + 40);
});
