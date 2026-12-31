import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";

import { appAtomRegistry } from "../../state/atom-registry";
import { previewEnvironment } from "../../state/preview";
import { environmentSession } from "../../state/session";
import { createLocalPortAccess, readConnected } from "./localServers";

const access = createLocalPortAccess({
  registry: appAtomRegistry,
  serversAtom: (environmentId) =>
    previewEnvironment.discoveredServers({ environmentId, input: {} }),
});

/** The person chose this port: let pages from this computer reach it. */
export const allowLocalPort = access.allow;
export const isLocalPortAllowed = access.isAllowed;

export const isComputerConnected = (environmentId: EnvironmentId) =>
  readConnected(appAtomRegistry, environmentSession.transportSessionAtom(environmentId));
