import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { Button, InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { MarketplaceDialog } from "./MarketplaceDialog";
import { McpServerDialog } from "./McpServerDialog";
import type { PluginsPageProps } from "./pluginsSearch";
import { SkillDialog } from "./SkillDialog";

type Adding = "address" | "command" | "marketplace" | "skill";

/** Puts the cursor in the library's search field once the list it belongs to is drawn. */
function focusSearch(tries = 20): void {
  const field = document.querySelector<HTMLInputElement>(
    'input[data-plugins-search], [data-plugins-search] input, input[type="search"]',
  );
  if (field) field.focus();
  else if (tries > 0) window.requestAnimationFrame(() => focusSearch(tries - 1));
}

/** The Add button with its menu and dialogs. */
export function AddPluginMenu({
  environmentId,
  environmentLabel,
  canManage,
  open,
  quiet = false,
}: PluginsPageProps & {
  /** A text button, for inside a sentence. */
  readonly quiet?: boolean;
}) {
  const gt = useGT();
  const [adding, setAdding] = useState<Adding | null>(null);
  if (!canManage) return null;
  const close = () => setAdding(null);
  return (
    <>
      <Menu>
        <MenuTrigger render={quiet ? <InlineButton /> : <Button size="default" />}>
          <T>Add</T>
          {quiet ? null : <ChevronDownIcon aria-hidden />}
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setAdding("address")}>{gt`MCP server by address`}</MenuItem>
          <MenuItem onClick={() => setAdding("command")}>{gt`MCP server by command`}</MenuItem>
          <MenuItem onClick={() => setAdding("marketplace")}>{gt`Plugin marketplace`}</MenuItem>
          <MenuItem onClick={() => setAdding("skill")}>{gt`Skill from a folder`}</MenuItem>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              open({ kind: "connectors" });
              window.requestAnimationFrame(() => focusSearch());
            }}
          >
            {gt`Find an MCP server`}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {adding === "address" || adding === "command" ? (
        <McpServerDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          mode={{ kind: "add" }}
          kind={adding === "address" ? "http" : "stdio"}
          onClose={close}
        />
      ) : null}
      {adding === "marketplace" ? (
        <MarketplaceDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          onAdded={(marketplace) => open({ marketplace })}
          onClose={close}
        />
      ) : null}
      {adding === "skill" ? (
        <SkillDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          onClose={close}
        />
      ) : null}
    </>
  );
}
