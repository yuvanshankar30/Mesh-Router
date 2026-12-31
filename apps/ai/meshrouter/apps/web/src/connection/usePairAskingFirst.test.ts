import { OLD_WELL_KNOWN } from "@meshrouter/contracts/legacyNames";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
  mapRemoteEnvironmentError,
} from "@meshrouter/client-runtime/connection";
import { RemoteEnvironmentAuthTimeoutError } from "@meshrouter/client-runtime/rpc";
import { expect, it } from "vite-plus/test";

import { noComputerAnswered } from "./usePairAskingFirst";

it("knows an address where no computer answers from one that said no", () => {
  const timedOut = new RemoteEnvironmentAuthTimeoutError({
    requestUrl: `http://192.168.1.30:3773${OLD_WELL_KNOWN}environment`,
    timeoutMs: 10_000,
  });
  expect(noComputerAnswered(mapRemoteEnvironmentError(timedOut))).toBe(true);

  const answered = [
    new ConnectionBlockedError({ reason: "authentication", detail: "The code was used." }),
    new ConnectionTransientError({ reason: "approval-pending", detail: "Waiting for approval." }),
    new ConnectionTransientError({
      reason: "remote-unavailable",
      detail: "The computer could not authorize the connection.",
      failureCause: "server_error",
    }),
    new Error("Something else"),
  ];
  expect(answered.map(noComputerAnswered)).toEqual([false, false, false, false]);
});
