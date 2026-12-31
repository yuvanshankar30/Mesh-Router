import { sessionTypeChoices } from "@meshrouter/client-runtime/session-types";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { SessionTypeMenu } from "./ComposerSessionType";

function Picker(props: { initial: string }) {
  const [value, setValue] = useState(props.initial);
  return (
    <div style={{ position: "fixed", bottom: 20, left: 20 }}>
      <output aria-label="Chosen">{value}</output>
      <SessionTypeMenu
        sessionType={{
          value,
          choices: sessionTypeChoices(
            [
              {
                id: "project:review.md",
                name: "Review",
                description: "Reads the change twice.",
                source: "project",
              },
            ],
            value,
          ),
          problems: [
            {
              path: "/home/me/.meshrouter/session-types/broken.md",
              message: "No text.",
              source: "computer",
            },
          ],
          onChange: setValue,
        }}
      />
    </div>
  );
}

it("offers the built-in types with what they do, then the project's own", async () => {
  await using screen = await render(<Picker initial="normal" />, { router: false }); // no routes involved
  await userEvent.click(screen.getByRole("button", { name: "Works as: Normal" }));
  await expect.element(page.getByRole("menuitemradio")).toHaveLength(6);
  await expect.element(page.getByRole("menuitemradio", { name: /^Normal/ })).toHaveFocus();
  await expect.element(page.getByText("From this project")).toBeVisible();
  await expect.element(page.getByText(/^From this computer: broken\.md: No text\.$/)).toBeVisible();
  const warning = document.querySelector('[data-slot="menu-popup"] p');
  const firstChoice = document.querySelector('[data-slot="menu-radio-item"]');
  expect(
    warning !== null && firstChoice !== null
      ? warning.compareDocumentPosition(firstChoice) & Node.DOCUMENT_POSITION_FOLLOWING
      : 0,
  ).toBeTruthy();

  await userEvent.click(page.getByText("Reads the sources, checks key claims and links them."));
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Chosen" }))
    .toHaveTextContent("research");

  await userEvent.click(screen.getByRole("button", { name: "Works as: Research" }));
  await userEvent.click(page.getByText("Reads the change twice."));
  await expect
    .element(screen.getByRole("status", { name: "Chosen" }))
    .toHaveTextContent("project:review.md");
});

it("says when the chosen file is gone", async () => {
  await using screen = await render(<Picker initial="computer:old.md" />, { router: false }); // no routes involved
  await userEvent.click(screen.getByRole("button", { name: "Works as: old.md" }));
  await expect.element(page.getByText("File not found. Works as Normal.")).toBeVisible();
});

function LongPicker() {
  const [value, setValue] = useState("computer:type-40");
  return (
    <div style={{ position: "fixed", bottom: 20, left: 20 }}>
      <SessionTypeMenu
        sessionType={{
          value,
          choices: sessionTypeChoices(
            Array.from({ length: 50 }, (_, index) => ({
              id: `computer:type-${index + 1}`,
              name: `Type ${index + 1}`,
              source: "computer" as const,
            })),
            value,
          ),
          problems: [],
          onChange: setValue,
        }}
      />
    </div>
  );
}

it("opens a long list at the chosen type, not the top", async () => {
  await using screen = await render(<LongPicker />, { router: false }); // no routes involved
  await userEvent.click(screen.getByRole("button", { name: "Works as: Type 40" }));
  await expect.element(page.getByRole("menuitemradio", { name: /^Type 40/ })).toHaveFocus();
  const scroller = document.querySelector<HTMLElement>('[data-slot="menu-popup"] > div');
  await vi.waitFor(() => expect(scroller?.scrollTop ?? 0).toBeGreaterThan(0));
});
