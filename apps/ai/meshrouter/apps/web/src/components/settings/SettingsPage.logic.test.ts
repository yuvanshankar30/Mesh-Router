import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { EnvironmentConnectionPhase } from "@meshrouter/client-runtime/connection";
import { describe, expect, it } from "vite-plus/test";

import { settingsEnvironment } from "./SettingsPage.logic";

const primary = EnvironmentId.make("primary");
const remote = EnvironmentId.make("remote");
const computer = (
  environmentId: EnvironmentId,
  phase: EnvironmentConnectionPhase,
  serverConfig: object | null = {},
) => ({ environmentId, connection: { phase }, serverConfig });

describe("settingsEnvironment", () => {
  it("starts on the primary computer, or the first one that is on", () => {
    const both = [computer(remote, "connected"), computer(primary, "connected")];
    expect(settingsEnvironment(both, null, primary).environment?.environmentId).toBe(primary);
    const primaryOff = [computer(primary, "offline"), computer(remote, "connected")];
    expect(settingsEnvironment(primaryOff, null, primary).environment?.environmentId).toBe(remote);
  });

  it("keeps the chosen computer while it reconnects and leaves it once it is off", () => {
    const shown = (phase: EnvironmentConnectionPhase) =>
      settingsEnvironment(
        [computer(primary, "connected"), computer(remote, phase)],
        remote,
        primary,
      );
    expect(shown("reconnecting").environment?.environmentId).toBe(remote);
    expect(shown("reconnecting").online.map((entry) => entry.environmentId)).toEqual([primary]);
    expect(shown("offline").environment?.environmentId).toBe(primary);
    expect(shown("error").environment?.environmentId).toBe(primary);
  });

  it("shows no computer before one has sent its settings", () => {
    const environments = [computer(primary, "connected", null)];
    const result = settingsEnvironment(environments, null, primary);
    expect(result.environment).toBeUndefined();
    expect(result.offline).toEqual([]);
    // The page waits for it, and only while there is something to wait for.
    expect(result.unanswered).toBe(true);
    const unanswered = (entry: ReturnType<typeof computer>) =>
      settingsEnvironment([entry], null, primary).unanswered;
    expect(unanswered(computer(primary, "connecting", null))).toBe(true);
    expect(unanswered(computer(primary, "connected"))).toBe(false);
    expect(unanswered(computer(primary, "offline", null))).toBe(false);
    expect(settingsEnvironment([], null, null).unanswered).toBe(false);
  });

  it("lists saved computers that are off, but not the one still shown", () => {
    const withOffline = [computer(primary, "connected"), computer(remote, "offline")];
    const result = settingsEnvironment(withOffline, null, primary);
    expect(result.environment?.environmentId).toBe(primary);
    expect(result.offline.map((entry) => entry.environmentId)).toEqual([remote]);

    const reconnecting = settingsEnvironment(
      [computer(primary, "connected"), computer(remote, "reconnecting")],
      null,
      primary,
    );
    expect(reconnecting.offline.map((entry) => entry.environmentId)).toEqual([remote]);

    const allOffline = settingsEnvironment(
      [computer(primary, "offline"), computer(remote, "error")],
      null,
      primary,
    );
    expect(allOffline.environment).toBeUndefined();
    expect(allOffline.online).toEqual([]);
    expect(allOffline.offline.map((entry) => entry.environmentId)).toEqual([primary, remote]);
  });

  it("lists as offline only computers that a retry can help, with or without settings", () => {
    const offline = (phase: EnvironmentConnectionPhase, serverConfig: object | null = {}) =>
      settingsEnvironment([computer(remote, phase, serverConfig)], null, primary).offline.length;
    expect(offline("available")).toBe(0);
    expect(offline("unsupported")).toBe(0);
    expect(offline("connecting")).toBe(0);
    expect(offline("offline", null)).toBe(1);
    expect(offline("error", null)).toBe(1);
  });
});
