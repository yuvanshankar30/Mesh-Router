import type { ServerProvider } from "@meshrouter/contracts/server";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

const instanceId = ProviderInstanceId.make("codex");
const codex: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

function Layout(props: { sidebar: number; panel: number }) {
  return (
    <div style={{ display: "flex", position: "fixed", inset: 0 }}>
      <div style={{ width: props.sidebar, flex: "none" }} />
      <div
        data-chat-column
        style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
      >
        <div style={{ flex: 1 }} />
        <div data-chat-composer-main-surface="true" style={{ height: 110, margin: 12 }}>
          <div style={{ marginTop: 76 }}>
            <ProviderModelPicker
              environmentId={null}
              activeInstanceId={instanceId}
              model="original"
              lockedProvider={null}
              instanceEntries={deriveProviderInstanceEntries([codex])}
              keybindings={[]}
              modelOptionsByInstance={
                new Map([[instanceId, [{ slug: "original", name: "Original model" }]]])
              }
              triggerAriaLabel="Choose model"
              effortColumn={<div data-testid="effort">Effort</div>}
              footer={<div>Footer</div>}
              onInstanceModelChange={() => {}}
            />
          </div>
        </div>
      </div>
      <div style={{ width: props.panel, flex: "none" }} />
    </div>
  );
}

it.each([
  { width: 1440, height: 900, sidebar: 260, panel: 480, columns: 2 },
  { width: 1100, height: 800, sidebar: 260, panel: 440, columns: 1 },
  { width: 800, height: 700, sidebar: 0, panel: 0, columns: 2 },
  { width: 390, height: 760, sidebar: 0, panel: 0, columns: 1 },
  { width: 390, height: 420, sidebar: 0, panel: 0, columns: 1 },
])(
  "stays in the chat column above the composer at $width x $height",
  async ({ width, height, sidebar, panel, columns }) => {
    await page.viewport(width, height);
    await using _screen = await render(<Layout sidebar={sidebar} panel={panel} />);
    await page.getByRole("button", { name: "Choose model" }).click();
    const search = page.getByPlaceholder("Search models...");
    await expect.element(search).toBeVisible();
    const popup = search.element().closest<HTMLElement>("[data-slot='popover-popup']")!;
    const composer = document.querySelector("[data-chat-composer-main-surface]")!;
    await expect.poll(() => popup.getAnimations().length).toBe(0);
    const box = popup.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(sidebar);
    expect(box.right).toBeLessThanOrEqual(width - panel);
    expect(box.top).toBeGreaterThanOrEqual(0);
    // A window too short for the lists lets the picker cover the composer instead of cutting it off.
    const floor = height < 600 ? height : composer.getBoundingClientRect().top;
    expect(box.bottom).toBeLessThanOrEqual(floor);
    const effort = page.getByTestId("effort").element().getBoundingClientRect();
    const list = search.element().getBoundingClientRect();
    expect(effort.left >= list.right || effort.right <= list.left ? 2 : 1).toBe(columns);
  },
);
