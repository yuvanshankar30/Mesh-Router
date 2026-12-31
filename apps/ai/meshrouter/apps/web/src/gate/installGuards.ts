import { isGateApp } from "../env";
import { clearEarlierSession, installGateGuards } from "./session";

async function prepareGate() {
  if (!isGateApp()) return true;
  installGateGuards();
  return clearEarlierSession();
}

export const gateReady = prepareGate();
