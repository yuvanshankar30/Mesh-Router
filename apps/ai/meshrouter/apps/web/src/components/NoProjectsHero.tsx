import { workspaceAreaProps } from "../lib/workspaceFocus";
import { connectionErrorText } from "@meshrouter/client-runtime/connection";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type { ServerSettings } from "@meshrouter/contracts/settings";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages } from "gt-react";
import { FolderOpenIcon, MessageSquareDashedIcon, PlusIcon } from "lucide-react";

import { openCommandPalette } from "../commandPaletteBus";
import { environmentCatalog } from "../connection/catalog";
import { isElectron } from "../env";
import { useScratchProject } from "../hooks/useScratchProject";
import { openFolder } from "../lib/openFolder";
import {
  useEnvironmentLabel,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { connectionFailures, noUsableAgent } from "./NoProjectsHero.logic";
import { Button } from "./ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

const NO_PROVIDERS_ATOM = Atom.make<ReadonlyArray<ServerProvider> | null>(null);
const NO_SETTINGS_ATOM = Atom.make<ServerSettings | null>(null);

export function NoProjectsHero() {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  // Its projects are unknown, so "add a project" alone would read as if they were gone.
  const { failed, allFailed } = connectionFailures(environments);
  const contentArea = workspaceAreaProps("home", 1, gt`Home`);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryLabel = useEnvironmentLabel(primaryEnvironmentId);
  const providers = useAtomValue(
    primaryEnvironmentId === null
      ? NO_PROVIDERS_ATOM
      : serverEnvironment.providersValueAtom(primaryEnvironmentId),
  );
  const settings = useAtomValue(
    primaryEnvironmentId === null
      ? NO_SETTINGS_ATOM
      : serverEnvironment.settingsValueAtom(primaryEnvironmentId),
  );
  const showNoAgent = !allFailed && primaryLabel !== null && noUsableAgent(providers, settings);
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const scratchTargetEnvironmentId = scratchEnvironmentId(primaryEnvironmentId);

  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
        {isElectron ? <WorkspacePageHeader electron /> : null}
        <Empty size="hero" className="flex-1">
          <div className="w-full max-w-lg px-8 py-12">
            <EmptyHeader className="max-w-none">
              <EmptyTitle>
                {allFailed ? <T>Could not connect</T> : <T>What should we work on?</T>}
              </EmptyTitle>
              {failed.map((environment) => (
                <EmptyDescription key={environment.environmentId}>
                  {connectionErrorText(environment.connection, m) ?? environment.label}
                </EmptyDescription>
              ))}
              {allFailed ? null : (
                <EmptyDescription>
                  {scratchTargetEnvironmentId === null
                    ? gt`Add a project to start your first chat.`
                    : gt`Add a project, or start without one.`}
                </EmptyDescription>
              )}
              {showNoAgent && primaryLabel !== null ? (
                <EmptyDescription>
                  {gt`No agent is signed in on ${{ computer: primaryLabel }}`}
                </EmptyDescription>
              ) : null}
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {allFailed ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      for (const { environmentId } of failed) void retryEnvironment(environmentId);
                    }}
                  >
                    <T>Retry now</T>
                  </Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => void openFolder()}>
                      <FolderOpenIcon className="size-4" />
                      <T>Open folder</T>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openCommandPalette({ open: "add-project" })}
                    >
                      <PlusIcon className="size-4" />
                      <T>Add project</T>
                    </Button>
                  </>
                )}
                {scratchTargetEnvironmentId === null ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void startScratchThread(scratchTargetEnvironmentId)}
                  >
                    <MessageSquareDashedIcon className="size-4" />
                    <T>Start without a project</T>
                  </Button>
                )}
                {showNoAgent ? (
                  <Button size="sm" variant="outline" render={<Link to="/welcome" />}>
                    <T>Set up an agent</T>
                  </Button>
                ) : null}
              </div>
            </EmptyHeader>
          </div>
        </Empty>
      </div>
    </SidebarInset>
  );
}
