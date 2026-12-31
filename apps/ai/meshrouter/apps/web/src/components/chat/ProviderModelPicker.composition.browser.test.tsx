import type { ServerProvider } from "@meshrouter/contracts/server";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@meshrouter/contracts/settings";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { OwnerWindowContext } from "../../lib/ownerWindow";
import { act, render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { PortalContainerContext } from "../ui/portal-container";
import { ProviderModelPicker } from "./ProviderModelPicker";

const instanceId = ProviderInstanceId.make("codex");

const workId = ProviderInstanceId.make("codex-work");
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

function Picker({
  accounts = [codex],
  onManageAccount,
}: {
  accounts?: readonly ServerProvider[];
  onManageAccount?: (instanceId: ProviderInstanceId) => void;
}) {
  const [activeId, setActiveId] = useState(instanceId);
  const [model, setModel] = useState("original");
  return (
    <>
      <output aria-label="Selected model">
        {activeId}/{model}
      </output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={activeId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries(accounts)}
        keybindings={[]}
        modelOptionsByInstance={
          new Map([
            [
              instanceId,
              [
                { slug: "original", name: "Original model" },
                { slug: "target", name: "Target model" },
              ],
            ],
            [
              workId,
              [
                { slug: "work", name: "Work model" },
                { slug: "original", name: "Original model" },
              ],
            ],
          ])
        }
        triggerAriaLabel="Choose model"
        onOpenProviderSetup={() => {}}
        {...(onManageAccount ? { onManageAccount } : {})}
        onInstanceModelChange={(id, selected) => {
          setActiveId(id);
          setModel(selected);
        }}
      />
    </>
  );
}

it.each([
  { personal: "OpenRouter Personal", work: "OpenRouter Work", badges: ["OP", "OW"] },
  { personal: "OpenRouter", work: "OpenRouter", badges: ["#1", "#2"] },
])(
  "labels two harness groups sharing an API logo ($personal / $work)",
  async ({ personal, work, badges }) => {
    const apiProvider = { id: "openrouter", name: "OpenRouter" };
    await using _screen = await render(
      <Picker
        accounts={[
          { ...codex, apiProvider, displayName: personal },
          {
            ...codex,
            apiProvider,
            driver: ProviderDriverKind.make("claudeAgent"),
            instanceId: workId,
            displayName: work,
          },
        ]}
      />,
    );
    await page.getByRole("button", { name: "Choose model" }).click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-model-picker-provider="codex"]')?.textContent).toContain(
        badges[0],
      );
      expect(
        document.querySelector('[data-model-picker-provider="codex-work"]')?.textContent,
      ).toContain(badges[1]);
    });
  },
);

it("keeps composition keys out of model selection and dismissal", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const key of ["Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        ...nativeEvent,
        bubbles: true,
        cancelable: true,
      });
      await act(() => search.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      await expect.element(search).toBeVisible();
      await expect
        .element(screen.getByRole("status", { name: "Selected model" }))
        .toHaveTextContent("codex/original");
    }
  }

  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("codex/target");
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(search).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("lists an account that still needs its sign-in by name, ready to pick", async () => {
  await using screen = await render(
    <Picker
      accounts={[
        codex,
        {
          ...codex,
          instanceId: workId,
          displayName: "Work",
          status: "error",
          auth: { status: "unauthenticated" },
          message: "Sign in from a long note about folders and commands.",
          setup: { canAuthenticate: true, canInstall: false },
        },
      ]}
    />,
  );
  await screen.getByRole("button", { name: /Choose model/ }).click();
  await page.getByRole("button", { name: /Account.*Codex/ }).click();
  const work = page.getByRole("menuitemradio", { name: /Work/ });
  // The name and the short state, not the provider's long note.
  await vi.waitFor(() => expect(work.element().textContent).toBe("WorkNot signed in"));
  await expect.element(work).not.toHaveAttribute("aria-disabled", "true");
});

it("leads from a signed-in account back to its sign-in", async () => {
  const onManageAccount = vi.fn();
  await using screen = await render(
    <Picker
      accounts={[{ ...codex, setup: { canAuthenticate: true, canInstall: false } }]}
      onManageAccount={onManageAccount}
    />,
  );
  await screen.getByRole("button", { name: /Choose model/ }).click();
  await page.getByRole("button", { name: /Account.*Codex/ }).click();
  await page.getByRole("menuitem", { name: "Manage account" }).click();
  expect(onManageAccount).toHaveBeenCalledWith(instanceId);
});

it("moves the current model to the chosen account when model order differs", async () => {
  await using screen = await render(
    <Picker
      accounts={[
        codex,
        {
          ...codex,
          instanceId: workId,
          displayName: "Work",
          usageLimits: {
            checkedAt: codex.checkedAt,
            windows: [
              { id: "primary", kind: "session", label: "5-hour", usedPercent: 40 },
              { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 75 },
              { id: "individual", kind: "other", label: "Credits", usedPercent: 100 },
            ],
          },
        },
        {
          ...codex,
          instanceId: ProviderInstanceId.make("codex-off"),
          displayName: "Off",
          enabled: false,
        },
      ]}
    />,
  );
  await screen.getByRole("button", { name: /Choose model/ }).click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toHaveFocus();
  await expect
    .element(page.getByRole("toolbar", { name: "Providers" }).getByRole("button"))
    .toHaveLength(2);
  await userEvent.tab();
  await expect
    .element(page.getByRole("button", { name: /Account.*Codex.*No limit data/ }))
    .toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect
    .element(page.getByRole("menuitemradio", { name: /Off: Disabled in settings/ }))
    .toHaveAttribute("aria-disabled", "true");
  await expect.element(page.getByRole("menuitemradio", { name: /Codex/ })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect
    .element(page.getByRole("menuitemradio", { name: /Work.*Weekly.*25% left/ }))
    .toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(search).toHaveFocus();
  await expect.element(page.getByRole("option", { name: /Work model/ })).toBeVisible();
  const selected = screen.getByRole("status", { name: "Selected model" });
  await expect.element(selected).toHaveTextContent("codex-work/original");
  await userEvent.keyboard("{Enter}");
  await expect.element(selected).toHaveTextContent("codex-work/original");
});

it("asks which account runs a favorite saved under another account", async () => {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: instanceId, model: "original" }],
  });
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await render(
    <Picker
      accounts={[
        codex,
        {
          ...codex,
          instanceId: workId,
          displayName: "Work",
          usageLimits: {
            checkedAt: codex.checkedAt,
            windows: [{ id: "primary", kind: "session", label: "5-hour", usedPercent: 40 }],
          },
        },
      ]}
    />,
  );
  await screen.getByRole("button", { name: /Choose model/ }).click();
  await page.getByRole("button", { name: "Favorites", exact: true }).click();
  await page.getByRole("button", { name: "Account: Codex" }).click();
  await page.getByRole("menuitemradio", { name: /Work.*5-hour.*60% left/ }).click();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("codex-work/original");
  await screen.getByRole("button", { name: /Choose model/ }).click();
  await page.getByRole("button", { name: "Favorites", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /Original model/ })).toHaveLength(1);
  await expect.element(page.getByRole("button", { name: "Account: Work" })).toBeVisible();
});

it("locks background scroll on the owning pop-out window instead of the main window", async () => {
  const popout = window.open("about:blank", "", "popup,width=640,height=480");
  if (popout === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popout.close() };

  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popout}>
        <PortalContainerContext value={popout.document.body}>
          <Picker />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popout.document.body,
    ),
  );

  const trigger = popout.document.querySelector<HTMLButtonElement>(
    'button[aria-label="Choose model"]',
  );
  if (trigger === null) throw new Error("expected model picker trigger in pop-out");
  await act(() => trigger.click());
  const pickerContent = await vi.waitFor(() => {
    const node = popout.document.querySelector<HTMLElement>("[data-model-picker-content]");
    expect(node).not.toBeNull();
    return node!;
  });

  const PopoutWheelEvent = (popout as typeof window).WheelEvent;
  const wheel = (target: EventTarget, Wheel: typeof WheelEvent = PopoutWheelEvent) => {
    const event = new Wheel("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  expect(wheel(popout.document.body)).toBe(true);
  expect(popout.document.body.style.overflow).toBe("hidden");
  expect(wheel(pickerContent)).toBe(false);
  expect(wheel(document.body, WheelEvent)).toBe(false);
  expect(document.body.style.overflow).not.toBe("hidden");

  await act(() => trigger.click());
  await vi.waitFor(() =>
    expect(popout.document.querySelector("[data-model-picker-content]")).toBeNull(),
  );
  expect(wheel(popout.document.body)).toBe(false);
  expect(popout.document.body.style.overflow).toBe("");
});
