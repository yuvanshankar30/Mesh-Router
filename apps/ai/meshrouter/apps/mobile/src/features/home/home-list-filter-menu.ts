import { orderPinnedEnvironmentsFirst } from "@meshrouter/client-runtime/state/presentation";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@meshrouter/contracts/environment";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import type { MenuAction } from "@react-native-menu/menu";
import { mSource, msg } from "gt-react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { MessageResolver } from "../../i18n/messages";
import type { HomeMenu } from "../../state/home-chrome";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly icon: (typeof ENVIRONMENT_MACHINE_SYMBOLS)[EnvironmentMachineKind];
}

/** A computer as the phone's chat list shows it. */
export interface HomeListComputer extends HomeListFilterMenuEnvironment {
  readonly connectionState: WorkspaceEnvironment["connectionState"];
  /** Out of reach. A first try or a short drop is neither online nor offline yet. */
  readonly offline: boolean;
}

function isOffline(environment: WorkspaceEnvironment): boolean {
  switch (environment.connectionState) {
    case "connected":
    case "connecting":
      return false;
    case "reconnecting":
      return environment.connectionError !== null;
    default:
      return true;
  }
}

export function homeListFilterEnvironments(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>,
) {
  return orderPinnedEnvironmentsFirst(
    Arr.sort(
      environments
        .filter((environment) => environment.isEnabled)
        .map((environment) => ({
          environmentId: environment.environmentId,
          label: environment.environmentLabel,
          icon: ENVIRONMENT_MACHINE_SYMBOLS[
            machineByEnvironmentId.get(environment.environmentId) ?? "server"
          ],
          connectionState: environment.connectionState,
          offline: isOffline(environment),
          isPinned: environment.isPinned,
        })),
      Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
    ),
    (environment) => environment.isPinned,
  );
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
}

export function buildHomeListFilterMenuItems(
  props: {
    readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly selectedEnvironmentId: EnvironmentId | null;
    readonly selectedProjectKey: string | null;
    readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
    readonly onProjectChange: (projectKey: string | null) => void;
    readonly onSelectThreads?: () => void;
  },
  resolve: MessageResolver = mSource,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    ...(props.onSelectThreads
      ? [
          {
            id: "select-threads",
            title: resolve(msg("Select chats")),
            icon: "checkmark.circle",
            onPress: props.onSelectThreads,
          },
        ]
      : []),
    {
      id: "environment",
      title: resolve(msg({ context: "filter menu heading" })`Computer`),
      items: [
        {
          id: "all-environments",
          title: resolve(msg("All computers")),
          selected: props.selectedEnvironmentId === null,
          onPress: () => props.onEnvironmentChange(null),
        },
        ...props.environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          icon: environment.icon,
          selected: props.selectedEnvironmentId === environment.environmentId,
          onPress: () => props.onEnvironmentChange(environment.environmentId),
        })),
      ],
    },
  ];

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: resolve(msg({ context: "filter menu heading" })`Project`),
      items: [
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          selected: props.selectedProjectKey === null,
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          id: `project:${project.key}`,
          title: project.label,
          selected: props.selectedProjectKey === project.key,
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  return items;
}

type HomeMenuActions = Pick<HomeMenu, "actions" | "onSelect">;

/** Pairs each row of a native menu, which only reports the chosen id, with what it does. */
function createMenuRows() {
  const runs = new Map<string, () => void>();
  return {
    row: (action: MenuAction & { readonly id: string }, run: () => void): MenuAction => {
      runs.set(action.id, run);
      return action;
    },
    onSelect: (id: string) => runs.get(id)?.(),
  };
}

const tick = (on: boolean) => (on ? "on" : "off");

const manageComputersTitle = msg("Manage computers");

/** What the computer row over the phone's chat list offers. One computer leaves nothing to pick. */
export function buildHomeComputerMenu(
  props: {
    readonly computers: ReadonlyArray<HomeListComputer>;
    readonly selectedEnvironmentId: EnvironmentId | null;
    readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
    readonly onManage: () => void;
  },
  resolve: MessageResolver = mSource,
): HomeMenuActions {
  const { row, onSelect } = createMenuRows();
  const { computers, selectedEnvironmentId, onEnvironmentChange } = props;
  return {
    actions: [
      ...(computers.length > 1
        ? [
            row(
              {
                id: "all-computers",
                title: resolve(msg("All computers")),
                image: "laptopcomputer",
                state: tick(selectedEnvironmentId === null),
              },
              () => onEnvironmentChange(null),
            ),
            ...computers.map(({ environmentId, icon, label, offline }) =>
              row(
                {
                  id: `computer:${environmentId}`,
                  title: label,
                  image: icon,
                  state: tick(environmentId === selectedEnvironmentId),
                  ...(offline
                    ? { subtitle: resolve(msg({ context: "connection status" })`Offline`) }
                    : {}),
                },
                () => onEnvironmentChange(environmentId),
              ),
            ),
          ]
        : []),
      row(
        { id: "manage-computers", title: resolve(manageComputersTitle), image: "gearshape" },
        props.onManage,
      ),
    ],
    onSelect,
  };
}

/** The phone's More menu: what the filter chips did, and what changes the list. */
export function buildHomeMoreMenu(
  props: {
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly selectedProjectKey: string | null;
    readonly onProjectChange: (projectKey: string | null) => void;
    /** Missing while the list has no chat to select. */
    readonly onSelectChats: (() => void) | undefined;
    readonly needsYouCount: number;
    readonly needsYouActive: boolean;
    readonly onToggleNeedsYou: () => void;
    readonly groupByProject: boolean;
    readonly onToggleGroupByProject: () => void;
    readonly onArrange: () => void;
    /** Missing while no filter is on. */
    readonly onReset: (() => void) | undefined;
    readonly onManageComputers: () => void;
  },
  resolve: MessageResolver = mSource,
): HomeMenuActions {
  const { row, onSelect } = createMenuRows();
  const count = props.needsYouCount;
  return {
    actions: [
      ...(props.onSelectChats
        ? [
            row(
              {
                id: "select-chats",
                title: resolve(msg("Select chats")),
                image: "checkmark.circle",
              },
              props.onSelectChats,
            ),
          ]
        : []),
      ...(count > 0
        ? [
            row(
              {
                id: "needs-you",
                title: resolve(msg`Needs you (${{ count }})`),
                image: "exclamationmark.circle",
                state: tick(props.needsYouActive),
              },
              props.onToggleNeedsYou,
            ),
          ]
        : []),
      ...(props.projects.length > 0
        ? [
            {
              id: "projects",
              title: resolve(msg({ context: "menu heading" })`Projects`),
              image: "folder",
              subactions: [
                row(
                  {
                    id: "all-projects",
                    title: resolve(msg("All projects")),
                    state: tick(props.selectedProjectKey === null),
                  },
                  () => props.onProjectChange(null),
                ),
                ...props.projects.map(({ key, label }) =>
                  row(
                    {
                      id: `project:${key}`,
                      title: label,
                      state: tick(key === props.selectedProjectKey),
                    },
                    () => props.onProjectChange(key),
                  ),
                ),
              ],
            },
          ]
        : []),
      row(
        {
          id: "group-by-project",
          title: resolve(msg("Group by project")),
          image: "square.stack",
          state: tick(props.groupByProject),
        },
        props.onToggleGroupByProject,
      ),
      row(
        { id: "arrange", title: resolve(msg("Arrange chats")), image: "line.3.horizontal" },
        props.onArrange,
      ),
      ...(props.onReset
        ? [
            row(
              { id: "reset-filters", title: resolve(msg("Reset filters")), image: "xmark.circle" },
              props.onReset,
            ),
          ]
        : []),
      row(
        {
          id: "manage-computers",
          title: resolve(manageComputersTitle),
          image: "laptopcomputer",
        },
        props.onManageComputers,
      ),
    ],
    onSelect,
  };
}
