import type { PluginKindFilter, PluginSort, PluginsOverview } from "@meshrouter/contracts/plugins";
import { useGT, useMessages } from "gt-react";
import { ListFilterIcon, SearchIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AddPluginMenu } from "./AddPluginMenu";
import { pluginCategoryName } from "./pluginCategories";
import type { PluginsPageProps, PluginsSearch } from "./pluginsSearch";
import { pluginAgentName } from "./pluginText";

/** Most marketplaces the filter menu lists before sending the person to all of them. */
const MENU_MARKETPLACES = 12;
const AGENTS = ["claudeAgent", "codex"] as const;

/** What the toolbar changes. A key set to `undefined` is taken out of the address. */
export type PluginFilterChange = Partial<
  Pick<PluginsSearch, "kind" | "agent" | "marketplace" | "category" | "order">
>;

/** Search, the All / Connectors / Skills switch, the filter and Add. It stays on top on scroll. */
export function PluginToolbar({
  page,
  search,
  overview,
  draft,
  onDraft,
  onChange,
}: {
  readonly page: PluginsPageProps;
  readonly search: PluginsSearch;
  readonly overview: PluginsOverview | null;
  /** The search field's text, which the address follows a moment later. */
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly onChange: (change: PluginFilterChange) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const input = useRef<HTMLInputElement>(null);
  const kind: PluginKindFilter = search.kind ?? "all";
  const drivers = overview?.sources.map((source) => source.driver) ?? [];
  const bothAgents = AGENTS.every((agent) => drivers.some((driver) => driver === agent));
  const marketplaces = overview?.marketplaces ?? [];
  const hasCounts = overview?.installsAsOf !== undefined;
  const orders: ReadonlyArray<readonly [PluginSort, string]> = [
    ["best", gt`Best match`],
    ...(hasCounts ? ([["installs", gt`Most installed`]] as const) : []),
    ["updated", gt`Recently updated`],
    ["name", gt({ context: "sort order" })`Name`],
  ];
  const category = overview?.categories.find((entry) => entry.id === search.category);
  const chips: ReadonlyArray<readonly [string, string, PluginFilterChange]> = [
    ...(search.agent === undefined
      ? []
      : [["agent", pluginAgentName(search.agent), { agent: undefined }] as const]),
    ...(search.marketplace === undefined
      ? []
      : [["marketplace", search.marketplace, { marketplace: undefined }] as const]),
    ...(search.category === undefined
      ? []
      : [
          [
            "category",
            pluginCategoryName({ id: search.category, name: category?.name ?? search.category }, m),
            { category: undefined },
          ] as const,
        ]),
    ...(search.order === undefined
      ? []
      : [
          [
            "order",
            orders.find(([order]) => order === search.order)?.[1] ?? search.order,
            { order: undefined },
          ] as const,
        ]),
  ];
  return (
    <div data-plugin-toolbar className="sticky top-0 z-10 flex flex-col gap-2 bg-background py-3">
      {/* Under 42 rem: search and Add, then the switch and the filter. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative order-1 min-w-0 flex-1">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            ref={input}
            type="text"
            role="searchbox"
            enterKeyHint="search"
            data-plugins-search
            aria-label={gt`Search plugins`}
            placeholder={gt`Search`}
            maxLength={100}
            dir="auto"
            value={draft}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && draft !== "") {
                event.preventDefault();
                onDraft("");
              }
            }}
            className="h-9 w-full min-w-0 rounded-lg border border-input bg-background ps-9 pe-10 text-base text-foreground outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm pointer-coarse:h-11"
          />
          {draft === "" ? null : (
            <Button
              size="icon"
              variant="ghost"
              aria-label={gt`Clear search`}
              className="absolute end-0 top-1/2 -translate-y-1/2 pointer-coarse:size-11"
              onClick={() => {
                onDraft("");
                input.current?.focus();
              }}
            >
              <XIcon aria-hidden />
            </Button>
          )}
        </div>
        <div aria-hidden className="order-3 h-0 basis-full @2xl:hidden" />
        <ToggleGroup
          aria-label={gt`Show`}
          value={[kind]}
          onValueChange={(values) => {
            const next = values[0] as PluginKindFilter | undefined;
            if (next !== undefined) onChange({ kind: next === "all" ? undefined : next });
          }}
          size="default"
          className="order-4 @2xl:order-2"
        >
          {(
            [
              ["all", gt`All`],
              ["connectors", gt`Connectors`],
              ["skills", gt`Skills`],
            ] as const
          ).map(([value, label]) => (
            <Toggle key={value} value={value} className="sm:h-9 pointer-coarse:h-11">
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon"
                variant="ghost"
                aria-label={gt`Filter`}
                className="order-5 size-9 sm:size-9 @2xl:order-3 pointer-coarse:size-11"
              />
            }
          >
            <ListFilterIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {bothAgents ? (
              <>
                <MenuGroup>
                  <MenuGroupLabel>{gt`Made for`}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={search.agent ?? ""}
                    onValueChange={(agent) => onChange({ agent: String(agent) || undefined })}
                  >
                    <MenuRadioItem closeOnClick value="">{gt`Any agent`}</MenuRadioItem>
                    {AGENTS.map((agent) => (
                      <MenuRadioItem closeOnClick key={agent} value={agent}>
                        {pluginAgentName(agent)}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
              </>
            ) : null}
            {marketplaces.length > 0 ? (
              <>
                <MenuGroup>
                  <MenuGroupLabel>{gt`Marketplace`}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={search.marketplace ?? ""}
                    onValueChange={(name) => onChange({ marketplace: String(name) || undefined })}
                  >
                    <MenuRadioItem closeOnClick value="">{gt({
                      context: "any marketplace",
                    })`Any`}</MenuRadioItem>
                    {marketplaces.slice(0, MENU_MARKETPLACES).map(({ name }) => (
                      <MenuRadioItem closeOnClick key={name} value={name}>
                        {name}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
                {marketplaces.length > MENU_MARKETPLACES ? (
                  <MenuItem onClick={() => page.open({ view: "marketplaces" })}>
                    {gt`All marketplaces`}
                  </MenuItem>
                ) : null}
                <MenuSeparator />
              </>
            ) : null}
            <MenuGroup>
              <MenuGroupLabel>{gt({ context: "noun, sort order" })`Sort`}</MenuGroupLabel>
              {/* Best match is what an address without an order gets. */}
              <MenuRadioGroup
                value={search.order ?? "best"}
                onValueChange={(order) =>
                  onChange({ order: order === "best" ? undefined : (order as PluginSort) })
                }
              >
                {orders.map(([order, label]) => (
                  <MenuRadioItem closeOnClick key={order} value={order}>
                    {label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>
        {page.canManage ? (
          <div className="order-2 flex shrink-0 empty:hidden @2xl:order-5">
            <AddPluginMenu {...page} />
          </div>
        ) : null}
      </div>
      {chips.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {chips.map(([key, label, change]) => (
            <li key={key} className="min-w-0 max-w-full">
              <Button
                size="sm"
                variant="outline"
                className="max-w-full pointer-coarse:h-11"
                aria-label={gt`Remove filter ${{ filter: label }}`}
                onClick={() => onChange(change)}
              >
                <bdi className="truncate">{label}</bdi>
                <XIcon aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
