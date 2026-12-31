/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real header rendered to text; the native views it draws with and the connection it reads are stood in */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import type { HomeListComputer } from "./home-list-filter-menu";
import { HomeListHeader } from "./HomeListHeader";

const text = vi.hoisted(() => ({ scale: 1 }));

vi.mock("react-native", () => {
  const Box = (props: {
    accessibilityLabel?: string;
    accessibilityValue?: { text: string };
    accessibilityRole?: string;
    className?: string;
    children?: ReactNode;
  }) => (
    <div
      role={props.accessibilityRole}
      aria-label={props.accessibilityLabel}
      aria-valuetext={props.accessibilityValue?.text}
      className={props.className}
    >
      {props.children}
    </div>
  );
  return { Pressable: Box, View: Box, useWindowDimensions: () => ({ fontScale: text.scale }) };
});
vi.mock("../../components/ui/AppText", () => {
  const Text = (props: { accessibilityRole?: string; children: ReactNode }) => (
    <span role={props.accessibilityRole}>{props.children}</span>
  );
  return { AppText: Text, ControlText: Text };
});
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string | { ios: string } }) => (
    <i data-symbol={typeof props.name === "string" ? props.name : props.name.ios} />
  ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: { actions: { title: string }[]; children: ReactNode }) => (
    <div data-menu={props.actions.map(({ title }) => title).join(", ")}>{props.children}</div>
  ),
}));
vi.mock("./WorkspaceConnectionTitle", () => ({
  WorkspaceConnectionLine: () => <hr data-status />,
}));

const computer = (id: string, offline = false): HomeListComputer => ({
  environmentId: EnvironmentId.make(id),
  label: id,
  icon: "desktopcomputer",
  connectionState: offline ? "offline" : "connected",
  offline,
});

const render = (props: Partial<ComponentProps<typeof HomeListHeader>> = {}) =>
  renderToStaticMarkup(
    <HomeListHeader
      searching={false}
      loading={false}
      computers={[computer("laptop"), computer("studio", true)]}
      selectedEnvironmentId={null}
      onEnvironmentChange={() => {}}
      onManageEnvironments={() => {}}
      pressure={<hr data-pressure />}
      onClearNeedsYou={undefined}
      project={null}
      {...props}
    />,
  );

const DOT = "bg-status-online";

describe("the head of the phone's chat list", () => {
  it("starts with the title, the status line and the computers", () => {
    const markup = render();
    expect(markup).toContain('<span role="header">Chats</span>');
    expect(markup).toContain("data-status");
    expect(markup).toContain('aria-label="All computers"');
    expect(markup).toContain('data-symbol="laptopcomputer"');
    expect(markup).toContain(DOT);
    expect(markup).toContain('data-menu="All computers, laptop, studio, Manage computers"');
    expect(markup).toContain("data-pressure");
  });

  it("says when the chosen computer, or the only one, is offline", () => {
    const chosen = render({ selectedEnvironmentId: EnvironmentId.make("studio") });
    expect(chosen).toContain('aria-label="studio" aria-valuetext="Offline"');
    expect(chosen).not.toContain(DOT);
    const only = render({ computers: [computer("studio", true)] });
    expect(only).toContain(">Offline<");
    expect(only).toContain('data-menu="Manage computers"');
  });

  it("puts the word Offline under the computer's name at the largest text", () => {
    const computers = [computer("studio", true)];
    const beside = /flex-1 flex-row items-center"><span>studio</;
    expect(render({ computers })).toMatch(beside);
    text.scale = 2;
    const large = render({ computers });
    text.scale = 1;
    expect(large).not.toMatch(beside);
    expect(large).toContain("<span>studio</span><span>Offline</span>");
  });

  it("names no computers before one is known", () => {
    expect(render({ computers: [] })).not.toContain("Computers");
  });

  it("shows each filter that is on, with a way out", () => {
    const markup = render({
      onClearNeedsYou: () => {},
      project: { name: "app", onNewChat: () => {}, onClear: () => {} },
    });
    expect(markup).toContain("Showing chats that need you");
    expect(markup).toContain("Project: app");
    expect(markup).toContain('aria-label="New chat in app"');
    expect(markup.split(">Clear<")).toHaveLength(3);
  });

  it("leaves only the filters while searching", () => {
    const markup = render({ searching: true, onClearNeedsYou: () => {} });
    expect(markup).toContain("Showing chats that need you");
    for (const part of ["Chats<", "data-status", "Computer", "data-pressure"]) {
      expect(markup).not.toContain(part);
    }
  });
});
