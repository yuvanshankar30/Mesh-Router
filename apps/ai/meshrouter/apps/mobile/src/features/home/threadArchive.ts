import {
  threadRuntimeCanArchive,
  type ThreadRuntimeSummary,
} from "@meshrouter/client-runtime/state/models";

export function threadCanArchive(runtime: ThreadRuntimeSummary | null | undefined): boolean {
  return threadRuntimeCanArchive(runtime);
}
