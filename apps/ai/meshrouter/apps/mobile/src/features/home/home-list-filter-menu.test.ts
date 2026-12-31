/* oxlint-disable meshrouter/no-mock-soup-in-tests -- pure menus under test; only the symbol names' file draws natively */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import {
  buildHomeComputerMenu,
  buildHomeMoreMenu,
  homeListFilterEnvironments,
} from "./home-list-filter-menu";

vi.mock("../../components/ui/AppSymbol", () => ({}));

const environment = (
  id: string,
  connectionState: WorkspaceEnvironment["connectionState"],
  connectionError: string | null = null,
): WorkspaceEnvironment => ({
  environmentId: EnvironmentId.make(id),
  environmentLabel: id,
  displayUrl: "",
  isRelayManaged: false,
  isEnabled: true,
  isPinned: false,
  connectionState,
  connectionError,
  connectionErrorTraceId: null,
});

const computers = (...environments: WorkspaceEnvironment[]) =>
  homeListFilterEnvironments(environments, new Map());

describe("computers", () => {
  it("calls one offline only once it cannot be reached", () => {
    expect(
      computers(
        environment("a", "connected"),
        environment("b", "connecting"),
        environment("c", "reconnecting"),
        environment("d", "reconnecting", "Timed out."),
        environment("e", "offline"),
        environment("f", "error", "Refused."),
      ).map(({ label, offline }) => [label, offline]),
    ).toEqual([
      ["a", false],
      ["b", false],
      ["c", false],
      ["d", true],
      ["e", true],
      ["f", true],
    ]);
  });

  it("offers all of them, each one, and where they are managed", () => {
    const onEnvironmentChange = vi.fn();
    const onManage = vi.fn();
    const list = computers(environment("laptop", "connected"), environment("studio", "offline"));
    const menu = buildHomeComputerMenu({
      computers: list,
      selectedEnvironmentId: list[1]!.environmentId,
      onEnvironmentChange,
      onManage,
    });
    expect(menu.actions.map(({ title, subtitle, state }) => [title, subtitle, state])).toEqual([
      ["All computers", undefined, "off"],
      ["laptop", undefined, "off"],
      ["studio", "Offline", "on"],
      ["Manage computers", undefined, undefined],
    ]);
    menu.onSelect(menu.actions[1]!.id!);
    menu.onSelect(menu.actions[0]!.id!);
    expect(onEnvironmentChange.mock.calls).toEqual([["laptop"], [null]]);
    menu.onSelect(menu.actions[3]!.id!);
    expect(onManage).toHaveBeenCalledOnce();
  });

  it("only leads to their settings when there is one", () => {
    const menu = buildHomeComputerMenu({
      computers: computers(environment("laptop", "connected")),
      selectedEnvironmentId: null,
      onEnvironmentChange: () => {},
      onManage: () => {},
    });
    expect(menu.actions.map(({ title }) => title)).toEqual(["Manage computers"]);
  });
});

describe("the More menu", () => {
  const more = (props: Partial<Parameters<typeof buildHomeMoreMenu>[0]> = {}) =>
    buildHomeMoreMenu({
      projects: [
        { key: "p1", label: "app" },
        { key: "p2", label: "site" },
      ],
      selectedProjectKey: "p2",
      onProjectChange: () => {},
      onSelectChats: () => {},
      needsYouCount: 2,
      needsYouActive: true,
      onToggleNeedsYou: () => {},
      groupByProject: false,
      onToggleGroupByProject: () => {},
      onArrange: () => {},
      onReset: () => {},
      onManageComputers: () => {},
      ...props,
    });

  it("lists everything the filter chips did, in order, with what is on", () => {
    const { actions } = more();
    expect(actions.map(({ title, state }) => [title, state])).toEqual([
      ["Select chats", undefined],
      ["Needs you (2)", "on"],
      ["Projects", undefined],
      ["Group by project", "off"],
      ["Arrange chats", undefined],
      ["Reset filters", undefined],
      ["Manage computers", undefined],
    ]);
    expect(actions[2]!.subactions!.map(({ title, state }) => [title, state])).toEqual([
      ["All projects", "off"],
      ["app", "off"],
      ["site", "on"],
    ]);
  });

  it("leaves out what would do nothing", () => {
    const { actions } = more({
      projects: [],
      onSelectChats: undefined,
      needsYouCount: 0,
      onReset: undefined,
    });
    expect(actions.map(({ title }) => title)).toEqual([
      "Group by project",
      "Arrange chats",
      "Manage computers",
    ]);
  });

  it("runs the chosen row, also one from the Projects submenu", () => {
    const onProjectChange = vi.fn();
    const onArrange = vi.fn();
    const menu = more({ onProjectChange, onArrange });
    menu.onSelect("project:p1");
    menu.onSelect("all-projects");
    menu.onSelect("arrange");
    menu.onSelect("projects");
    expect(onProjectChange.mock.calls).toEqual([["p1"], [null]]);
    expect(onArrange).toHaveBeenCalledOnce();
  });
});
