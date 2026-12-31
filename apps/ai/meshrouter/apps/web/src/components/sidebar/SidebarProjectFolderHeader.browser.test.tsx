import { ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarProjectFolderHeader } from "./SidebarProjectFolderHeader";

const run = {
  runId: "run" as never,
  assistantMessageId: null,
  requestedAt: "2026-03-09T10:00:00.000Z",
  startedAt: "2026-03-09T10:00:00.000Z",
};
const runtime = {
  providerName: "Codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  lastError: null,
  updatedAt: "2026-03-09T10:00:00.000Z",
};
const working = makeThreadFixture({
  id: ThreadId.make("working"),
  latestRun: { ...run, status: "running", completedAt: null } as never,
  runtime: { ...runtime, status: "running", activeRunId: "run" } as never,
});
const finished = makeThreadFixture({
  id: ThreadId.make("finished"),
  latestRun: { ...run, status: "completed", completedAt: "2026-03-09T10:05:00.000Z" } as never,
  lastVisitedAt: "2026-03-09T10:01:00.000Z",
  runtime: { ...runtime, status: "completed", activeRunId: null } as never,
});

it("draws a closed folder at work as a ring and a finished one as a filled dot", async () => {
  const folder = { projectKey: "folder", displayName: "Folder" } as SidebarProjectSnapshot;
  const ignore = () => {};
  const header = (thread: typeof working) => (
    <SidebarProjectFolderHeader
      group={folder}
      collapsed
      hiddenThreads={[thread]}
      onDragProject={undefined}
      draggedProject={undefined}
      onDropProject={ignore}
      onToggle={ignore}
      onNewThread={ignore}
      onContextMenu={ignore}
    />
  );
  await using screen = await render(header(working));
  const dot = (state: string) => getComputedStyle(screen.getByText(state).element().parentElement!);
  const clear = "rgba(0, 0, 0, 0)";
  expect(dot(", working").backgroundColor).toBe(clear);
  expect(Number.parseFloat(dot(", working").borderTopWidth)).toBeGreaterThan(0);

  await screen.rerender(header(finished));
  expect(dot(", done").backgroundColor).not.toBe(clear);
});
