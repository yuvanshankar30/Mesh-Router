import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import {
  MESH_PROJECT_FILE_NAME,
  type MeshProjectFile,
  type MeshProjectFileScript,
} from "@meshrouter/contracts/meshProjectFile";
import { parseMeshProjectFile } from "@meshrouter/shared/meshProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<MeshProjectFileScript> = [];

export interface MeshProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: MeshProjectFile | null;
  scripts: ReadonlyArray<MeshProjectFileScript>;
  refresh: () => void;
}

export function useMeshProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): MeshProjectFileState {
  const query = useProjectFileQuery(environmentId, cwd ?? "", MESH_PROJECT_FILE_NAME, cwd !== null);
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseMeshProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
