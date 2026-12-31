import { resolveFilesystemReadAccess } from "@meshrouter/client-runtime/state/filesystem";
import { isScratchProject } from "@meshrouter/client-runtime/state/projects";
import type { EnvironmentProject } from "@meshrouter/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@meshrouter/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@meshrouter/contracts/settings";
import { MESH_PROJECT_FILE_NAME } from "@meshrouter/contracts/meshProjectFile";
import {
  resolveNewThreadEnvMode,
  resolveProjectSettings,
} from "@meshrouter/shared/projectSettings";
import { parseMeshProjectFile } from "@meshrouter/shared/meshProjectFile";

import { useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";

/**
 * A project's new-task defaults: server settings merged with its meshrouter.json. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const fileAccessSession = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const fileEnvironment = useEnvironmentConnection(project?.environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    m,
  );
  const fileAccessPending = hasWorkspace && fileAccess.isPending;
  const meshProjectFileQuery = useEnvironmentQuery(
    fileAccess.canReadFiles && hasWorkspace
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: MESH_PROJECT_FILE_NAME,
            allowMissing: true,
          },
        })
      : null,
  );
  const meshProjectFileData = meshProjectFileQuery.data as ProjectReadFileResult | null;
  const meshProjectFile =
    meshProjectFileData === null ||
    meshProjectFileData.exists === false ||
    meshProjectFileData.truncated
      ? null
      : parseMeshProjectFile(meshProjectFileData.contents);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    meshProjectFile,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While meshrouter.json loads, the environment default is provisional; meshrouter.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (!meshProjectFileQuery.isPending && !fileAccessPending);
  const retryFailedProjectFile = () => {
    if (meshProjectFileQuery.error !== null && !meshProjectFileQuery.isPending) {
      meshProjectFileQuery.refresh();
    }
  };
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
    retryFailedProjectFile,
  };
}
