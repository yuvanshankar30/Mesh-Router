/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real component rendered to text; the native views it draws with are stood in */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const screen = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock("react-native", () => ({
  useWindowDimensions: () => screen,
  View: (props: { accessibilityLabel: string; className: string; children: ReactNode }) => (
    <div aria-label={props.accessibilityLabel} className={props.className}>
      {props.children}
    </div>
  ),
}));
vi.mock("./AppText", () => ({
  AppText: (props: { textRole: string; className: string; children: ReactNode }) => (
    <span className={`${props.textRole} ${props.className}`}>{props.children}</span>
  ),
}));

import { DiffCounts } from "./DiffCounts";

const textOf = (markup: string) => markup.replaceAll(/<[^>]+>/g, " ").trim();

it("shows both numbers with separators and a true minus sign, under one label", () => {
  const markup = renderToStaticMarkup(<DiffCounts additions={462060} deletions={0} />);
  expect(textOf(markup)).toMatch(/^\+462,060\s+−0$/);
  expect(markup).toContain('aria-label="462,060 lines added, 0 removed"');
  expect(markup).toContain("rowDetail");
});

it("takes a label that says whose lines they are, and a small size", () => {
  const markup = renderToStaticMarkup(
    <DiffCounts additions={0} deletions={4} size="small" accessibilityLabel="4 lines removed" />,
  );
  expect(markup).toContain('aria-label="4 lines removed"');
  expect(markup).not.toContain("rowDetail");
});

it("draws nothing when nothing changed", () => {
  expect(renderToStaticMarkup(<DiffCounts additions={0} deletions={0} />)).toBe("");
});

it("puts the counts on two lines only when the text is large", () => {
  const draw = () => renderToStaticMarkup(<DiffCounts additions={31} deletions={4} />);
  expect(draw()).not.toContain("flex-wrap");
  screen.fontScale = 3;
  expect(draw()).toContain("flex-wrap");
  screen.fontScale = 1;
});
