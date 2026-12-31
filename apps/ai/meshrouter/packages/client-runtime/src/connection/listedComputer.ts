import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

import { isListedComputerError, type ListedComputerError } from "./model.ts";

/**
 * Pairs, and asks before the address takes over a computer the website lists. The first try spends
 * no pairing code then, and a yes holds only for the computer it was asked about. Null after a no.
 */
export async function pairAskingFirst<A, E>(
  pair: (
    replaceListed?: EnvironmentId,
  ) => Promise<AsyncResult.Success<A, E> | AsyncResult.Failure<A, E>>,
  ask: (error: ListedComputerError) => Promise<boolean>,
): Promise<AsyncResult.Success<A, E> | AsyncResult.Failure<A, E> | null> {
  let result = await pair();
  while (result._tag === "Failure") {
    const error = Cause.squash(result.cause);
    if (!isListedComputerError(error)) break;
    if (!(await ask(error))) return null;
    result = await pair(error.environmentId);
  }
  return result;
}
