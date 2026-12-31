import { OrchestratorMcpFailure } from "@meshrouter/contracts/orchestratorMcp";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { OrchestratorHelperLimitError } from "../orchestration-v2/HelperPlaces.ts";

const isHelperLimitError = Schema.is(OrchestratorHelperLimitError);

/** The failure an agent reads when `error`, or what caused it, is a helper limit. */
export const helperLimitFailure = (error: unknown): OrchestratorMcpFailure | undefined => {
  let current = error;
  for (let depth = 0; depth < 10; depth += 1) {
    if (isHelperLimitError(current)) {
      return new OrchestratorMcpFailure({ code: "helper_limit_reached", message: current.message });
    }
    if (!Predicate.hasProperty(current, "cause")) return undefined;
    current = current.cause;
  }
  return undefined;
};
