import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { PluginItem } from "@meshrouter/contracts/plugins";
import { useLocation, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { settingsEnvironment } from "../settings/SettingsPage.logic";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PluginDetailPage } from "./PluginDetailPage";
import { PluginLibrary, usePluginListTitle } from "./PluginLibrary";
import { pluginListKey, showsPluginResults, useHeldSearch } from "./pluginLists";
import type { PluginsPageProps, PluginsSearch } from "./pluginsSearch";
import { YourPluginsPage } from "./YourPlugins";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The list a search was started over, so clearing it goes back there. */
    readonly pluginSearchOver?: string;
  }
}

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

/** Scroll places by list, so Back finds the one that was left. */
function scrollPlaces() {
  const places = new Map<string, number>();
  return {
    of: (listKey: string) => places.get(listKey) ?? 0,
    keep: (listKey: string, top: number) => void places.set(listKey, top),
    forget: (listKey: string) => void places.delete(listKey),
  };
}

/** Plugins, skills and MCP servers of one computer. */
export function PluginsPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/plugins" });
  const navigate = useNavigate();
  const { environments, isReady } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  // Stays on the first computer shown: another coming online must not move the page.
  const [shownId, setShownId] = useState<EnvironmentId | null>(null);
  const { online, offline, environment } = settingsEnvironment(
    environments,
    environments.find(({ environmentId }) => environmentId === search.env)?.environmentId ??
      shownId,
    primaryEnvironmentId,
  );
  if (environment && shownId !== environment.environmentId) setShownId(environment.environmentId);
  const canManage = useEnvironmentScope(
    environment?.environmentId ?? null,
    AuthProvidersManageScope,
  );
  const supported = environment?.serverConfig?.environment.capabilities.plugins === true;
  const router = useRouter();
  const searchOver = useLocation({ select: ({ state }) => state.pluginSearchOver });
  const [places] = useState(scrollPlaces);
  const [rows] = useState(() => new Map<string, PluginItem>());
  const go = (next: Omit<PluginsSearch, "env">, over?: string) => {
    // A list opened forward starts at its top; an item over a list leaves it where it is.
    if (next.item === undefined) places.forget(pluginListKey(next));
    void navigate({
      to: "/plugins",
      search: { env: search.env, ...next },
      state: over === undefined ? {} : { pluginSearchOver: over },
    });
  };
  const open = (next: Omit<PluginsSearch, "env">, row?: PluginItem) => {
    if (row) rows.set(row.id, row);
    go(next);
  };
  const replace = (next: Omit<PluginsSearch, "env">) =>
    void navigate({
      to: "/plugins",
      search: { env: search.env, ...next },
      replace: true,
      state: true,
    });
  /** The first letter is a step Back undoes, the rest replace it, and clearing it undoes it. */
  const searchFor = (next: Omit<PluginsSearch, "env">) => {
    const under = pluginListKey({ ...next, q: undefined });
    if (next.q === undefined && searchOver === under) router.history.back();
    else if (next.q !== undefined && search.q === undefined) go(next, under);
    else replace(next);
  };

  // The list under a detail page or "Your plugins" stays mounted, so Back finds it as it was.
  const over = search.item !== undefined || search.view === "installed";
  const [under, setUnder] = useState<PluginsSearch | null>(over ? null : search);
  if (!over && (under === null || pluginListKey(under) !== pluginListKey(search))) setUnder(search);
  const list = over ? under : search;
  const { shown, late } = useHeldSearch(
    environment && supported ? environment.environmentId : null,
    list,
  );

  const page: PluginsPageProps | null = environment
    ? {
        environmentId: environment.environmentId,
        environmentLabel: environment.label,
        canManage,
        open,
        replace,
      }
    : null;

  const offlineRows = offline.map((computer) => (
    <div key={computer.environmentId} className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {gt`${{ environment: computer.label }} is offline`}
      </span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void retryEnvironment(computer.environmentId)}
      >
        {gt`Retry now`}
      </Button>
    </div>
  ));
  const front = !over && !showsPluginResults(search) && search.view === undefined;

  return (
    <SidebarInset
      {...workspaceAreaProps("plugins", 1, gt`Plugins`)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className={cn(!front && "border-b")}>
          {page !== null && !front ? (
            <WorkspaceBreadcrumb ariaLabel={gt`Plugins breadcrumb`} className="flex-1">
              <WorkspaceBreadcrumbItem>
                <button
                  type="button"
                  className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => open({})}
                >
                  <T>Plugins</T>
                </button>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator />
              <WorkspaceBreadcrumbItem current>
                {supported ? <CurrentName page={page} search={search} rows={rows} /> : null}
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          ) : (
            <span className="min-w-0 flex-1" />
          )}
          {environment &&
          search.item === undefined &&
          online.some((other) => other !== environment) ? (
            <Select
              value={environment.environmentId}
              onValueChange={(id) => {
                if (id === null) return;
                setShownId(id);
                // Another computer has other lists, so it starts at the front page.
                void navigate({ to: "/plugins", search: { env: id }, replace: true });
              }}
            >
              <SelectTrigger
                aria-label={gt`Computer`}
                size="compact"
                variant="ghost"
                className="w-auto min-w-0"
              >
                <SelectValue>{environment.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {online.map(({ environmentId, label }) => (
                  <SelectItem key={environmentId} value={environmentId}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </WorkspacePageHeader>
        <div className="relative min-h-0 flex-1">
          {page === null ? (
            // Nothing until the computers are known, so no line flashes by.
            isReady ? (
              <Message>
                {offline.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {gt`Connect a computer to see its plugins.`}
                  </p>
                ) : null}
                {offlineRows}
              </Message>
            ) : null
          ) : !supported ? (
            <Message>
              <p className="text-sm text-muted-foreground">
                {gt`Update MeshRouter on ${{ computer: page.environmentLabel }} to see its plugins.`}
              </p>
              {offlineRows}
            </Message>
          ) : (
            <>
              {list === null || shown === null ? null : (
                <KeptScroll
                  key={page.environmentId}
                  listKey={pluginListKey(shown)}
                  places={places}
                  hidden={over}
                >
                  <PluginLibrary
                    {...page}
                    search={list}
                    shown={shown}
                    late={late}
                    searchFor={searchFor}
                    hidden={over}
                    footer={offlineRows}
                  />
                </KeptScroll>
              )}
              {over ? (
                <ScrollArea
                  key={`${page.environmentId}:${search.item ?? "installed"}`}
                  className="absolute inset-0"
                  observeContent
                >
                  {search.item !== undefined ? (
                    <PluginDetailPage {...page} itemId={search.item} row={rows.get(search.item)} />
                  ) : (
                    <YourPluginsPage {...page} kind={search.kind ?? "all"} />
                  )}
                </ScrollArea>
              ) : null}
            </>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

function Message({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-col gap-3 px-5 pt-6 sm:px-8">{children}</div>;
}

/** The breadcrumb's last step: the item's name, or the list's. */
function CurrentName({
  page,
  search,
  rows,
}: {
  readonly page: PluginsPageProps;
  readonly search: PluginsSearch;
  readonly rows: ReadonlyMap<string, PluginItem>;
}) {
  const { environmentId } = page;
  // Both are queries the page under this one already makes.
  const overview = useEnvironmentQuery(
    pluginsEnvironment.overview({ environmentId, input: { kind: search.kind ?? "all" } }),
  ).data;
  const item = useEnvironmentQuery(
    search.item === undefined
      ? null
      : pluginsEnvironment.detail({ environmentId, input: { id: search.item } }),
  ).data?.item;
  const title = usePluginListTitle(search, overview?.categories ?? []);
  return (
    <WorkspaceBreadcrumbText>
      <bdi>{search.item === undefined ? title : (item ?? rows.get(search.item))?.name}</bdi>
    </WorkspaceBreadcrumbText>
  );
}

/** The library in a scroll of its own that remembers a place for each list, also while hidden. */
function KeptScroll({
  listKey,
  places,
  hidden,
  children,
}: {
  readonly listKey: string;
  readonly places: ReturnType<typeof scrollPlaces>;
  readonly hidden: boolean;
  readonly children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLElement | null>(null);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- the scroll place of a DOM node
  useLayoutEffect(() => {
    const viewport = root.current?.querySelector(VIEWPORT);
    if (viewport) viewport.scrollTop = places.of(listKey);
  }, [listKey, places]);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- the focus of a DOM node
  useLayoutEffect(() => {
    // The page over this one is gone, and the focus with it: it returns to what opened that page.
    const focused = document.activeElement ?? document.body;
    if (!hidden && (focused === document.body || root.current?.contains(focused))) {
      pressed.current?.focus({ preventScroll: true });
    }
  }, [hidden]);
  return (
    <div
      ref={root}
      onClickCapture={(event) => {
        pressed.current = (event.target as HTMLElement).closest("button");
      }}
      // Invisible, not removed: its rows and scroll place wait for Back.
      className={cn("absolute inset-0", hidden && "invisible")}
      onScrollCapture={(event) => {
        const target = event.target as HTMLElement;
        if (!hidden && target.matches(VIEWPORT)) places.keep(listKey, target.scrollTop);
      }}
    >
      <ScrollArea className="h-full" observeContent>
        {children}
      </ScrollArea>
    </div>
  );
}
