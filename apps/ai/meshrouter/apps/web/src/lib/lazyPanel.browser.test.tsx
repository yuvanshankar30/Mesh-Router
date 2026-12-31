import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { DiffPanel, preloadRightPanelSurface } from "../components/chat/rightPanelSurfacePreload";
import { DiffPanelCodeLoading } from "../components/DiffPanelShell";
import { lazyPanel } from "./lazyPanel";

it("shows the panel's shape while its code arrives, and loads the code once", async () => {
  const code = Promise.withResolvers<{ default: () => React.ReactNode }>();
  const load = vi.fn(() => code.promise);
  const Panel = lazyPanel(load, () => <DiffPanelCodeLoading mode="embedded" />);
  Panel.preload();
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());

  await using screen = await render(<Panel />, { router: false /* no routes involved */ });
  const loading = screen.getByRole("status", { name: "Loading diff…" });
  await expect.element(loading).toBeInTheDocument();
  expect(screen.container.querySelector("[data-surface-subheader]")).not.toBeNull();

  code.resolve({ default: () => <p>Changed files</p> });
  await expect.element(screen.getByText("Changed files")).toBeInTheDocument();
  await expect.element(loading).not.toBeInTheDocument();
});

it("the Changes tab loads its panel's code ahead", () => {
  using preload = vi.spyOn(DiffPanel, "preload").mockImplementation(() => {});
  preloadRightPanelSurface("diff");
  expect(preload).toHaveBeenCalledOnce();
});
