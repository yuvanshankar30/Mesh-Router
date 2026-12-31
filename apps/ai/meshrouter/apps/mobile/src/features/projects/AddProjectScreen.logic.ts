import { newTaskFlowKey } from "../threads/new-task-flow-state";
import { isDraftThreadRoute, type NewTaskDraftRouteParams } from "../threads/thread-route-state";

interface StackRoute {
  readonly key: string;
  readonly name: string;
  readonly params?: object;
}

const firstParam = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/** The project chooser Add project opened from, if it opened from one. */
function chooserIndexOf(routes: ReadonlyArray<StackRoute>): number {
  const index = routes.findLastIndex((route) => !route.name.startsWith("AddProject"));
  return routes[index]?.name === "NewTaskProject" ? index : -1;
}

/**
 * The id of the new chat that chooser is picking a project for. What the chat was asked to do when
 * it was started, such as to listen, is kept under it.
 */
export function chooserRequestId(routes: ReadonlyArray<StackRoute>): string | undefined {
  const params = routes[chooserIndexOf(routes)]?.params;
  return firstParam((params as { requestId?: string | string[] } | undefined)?.requestId);
}

/**
 * The draft whose project chooser opened Add project, so the added project is picked for it as
 * choosing one in the chooser is. Null when Add project opened from anywhere else.
 */
export function chooserDraftKey(
  routes: ReadonlyArray<StackRoute>,
  readFlowDraftKey: (flowKey: string) => string | null,
): string | null {
  const chooserIndex = chooserIndexOf(routes);
  const chooser = routes[chooserIndex];
  if (chooser === undefined) return null;
  const savedDraftId = firstParam((chooser.params as { draftId?: string | string[] })?.draftId);
  if (savedDraftId !== undefined) return savedDraftId;
  const draftRoute = routes[chooserIndex - 1];
  if (draftRoute === undefined || !isDraftThreadRoute(draftRoute)) return null;
  const flowKey = newTaskFlowKey(draftRoute);
  const draft = (draftRoute.params as { draft: NewTaskDraftRouteParams }).draft;
  return (flowKey && readFlowDraftKey(flowKey)) ?? firstParam(draft.draftId) ?? null;
}
