import type { ApiAccountCheck } from "@meshrouter/client-runtime/api-accounts";
import { squashAtomCommandFailure } from "@meshrouter/client-runtime/state/runtime";
import {
  ApiProviderCheckError,
  type ApiProviderModel,
  type CheckApiProviderInput,
} from "@meshrouter/contracts/apiProvider";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const isCheckError = Schema.is(ApiProviderCheckError);

/** Tests a key on the server. An edit resets it, which also drops an answer still on its way. */
export function useApiProviderCheck(environmentId: EnvironmentId) {
  const gt = useGT();
  const run = useAtomCommand(serverEnvironment.checkApiProvider, { reportFailure: false });
  const [check, setCheck] = useState<ApiAccountCheck>({ state: "idle" });
  // The input holds the key, so it lives in memory only while its check runs.
  const latest = useRef<{ requestId: number; input: string | null }>({
    requestId: 0,
    input: null,
  });

  const reset = () => {
    latest.current = { requestId: latest.current.requestId + 1, input: null };
    setCheck({ state: "idle" });
  };

  const start = async (
    input: CheckApiProviderInput,
    onResult?: {
      readonly found?: (models: ReadonlyArray<ApiProviderModel>) => void;
      readonly badKey?: () => void;
    },
  ) => {
    const signature = JSON.stringify(input);
    if (latest.current.input === signature) return;
    const requestId = latest.current.requestId + 1;
    latest.current = { requestId, input: signature };
    setCheck({ state: "checking", requestId });
    const result = await run({ environmentId, input });
    if (latest.current.requestId !== requestId) return;
    latest.current.input = null;
    if (result._tag === "Success") {
      setCheck({ state: "ok", ...result.value });
      onResult?.found?.(result.value.models);
      return;
    }
    const error = squashAtomCommandFailure(result);
    if (isCheckError(error)) {
      setCheck({ state: "failed", reason: error.reason, detail: error.detail });
      if (error.reason === "badKey") onResult?.badKey?.();
      return;
    }
    setCheck({
      state: "failed",
      // Any reason without its own sentence shows the detail.
      reason: "unknownProvider",
      detail: gt`The check did not finish. Try again.`,
    });
  };

  return { check, reset, start };
}
