import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { settingsEnvironment } from "../settings/SettingsPage.logic";
import { ScrollArea } from "../ui/scroll-area";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PluginDetailPage } from "./PluginDetailPage";
import { PluginLibrary } from "./PluginLibrary";
import type { PluginsPageProps, PluginsSearch } from "./pluginsSearch";
import { YourPluginsPage } from "./YourPlugins";

/** Plugins, skills and MCP servers of one computer. Piece "library" finishes this frame. */
export function PluginsPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/plugins" });
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environment } = settingsEnvironment(
    environments,
    environments.find(({ environmentId }) => environmentId === search.env)?.environmentId ?? null,
    primaryEnvironmentId,
  );
  const canManage = useEnvironmentScope(
    environment?.environmentId ?? null,
    AuthProvidersManageScope,
  );
  const go = (next: Omit<PluginsSearch, "env">, replace: boolean) =>
    void navigate({ to: "/plugins", search: { env: search.env, ...next }, replace });
  const page: PluginsPageProps | null = environment
    ? {
        environmentId: environment.environmentId,
        environmentLabel: environment.label,
        canManage,
        open: (next) => go(next, false),
      }
    : null;
  return (
    <SidebarInset
      {...workspaceAreaProps("plugins", 1, gt`Plugins`)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <h1 className="truncate text-sm font-medium">
            <T>Plugins</T>
          </h1>
        </WorkspacePageHeader>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          {page === null ? null : search.item !== undefined ? (
            <PluginDetailPage {...page} itemId={search.item} />
          ) : search.view === "installed" ? (
            <YourPluginsPage {...page} kind={search.kind ?? "all"} />
          ) : (
            <PluginLibrary {...page} search={search} replace={(next) => go(next, true)} />
          )}
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}
