import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: (props: {
    accessibilityLabel: string;
    accessibilityValue?: { text: string };
    children: ReactNode;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      aria-valuetext={props.accessibilityValue?.text}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("../../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => children,
}));

import { ListFilterMenu } from "./ListFilterMenu";

it("tells VoiceOver which choice is picked, not only what the filter is for", () => {
  const pill = renderToStaticMarkup(
    <ListFilterMenu
      label="Studio Mac"
      accessibilityLabel="Filter chats by computer"
      actions={[]}
      onSelect={() => {}}
    />,
  );
  expect(pill).toContain('aria-label="Filter chats by computer"');
  expect(pill).toContain('aria-valuetext="Studio Mac"');
});
