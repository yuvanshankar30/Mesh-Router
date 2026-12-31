import { AuthProvidersManageScope } from "@meshrouter/contracts/auth";
import { ProjectId } from "@meshrouter/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@meshrouter/contracts/managedPolicy";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@meshrouter/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderInstanceOverridePatch,
  managedInstanceLocks,
  canWriteProviderOverride,
  resolveProviderInstanceEnablement,
  resolveRemoteOperateAccess,
  planProviderInstanceRemoval,
  providerInstanceRemovalPrompt,
  withProviderAccentColor,
  withProviderDisplayName,
} from "./providerInstanceSettings.ts";

describe("buildProviderInstanceOverridePatch", () => {
  const projectId = ProjectId.make("project-a");
  const instanceId = ProviderInstanceId.make("codex_work");

  it("writes the same choice to every checkout of the project", () => {
    const siblingId = ProjectId.make("project-a-worktree");
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [siblingId]: { newWorktreesStartFromOrigin: true },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId, siblingId], instanceId, false),
    ).toEqual({
      [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      [siblingId]: {
        newWorktreesStartFromOrigin: true,
        providerInstances: { [instanceId]: { enabled: false } },
      },
    });
  });

  it("sends providerInstances: {} explicitly when clearing the last instance override leaves other keys", () => {
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [projectId]: {
          newWorktreesStartFromOrigin: true,
          providerInstances: { [instanceId]: { enabled: true } },
        },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId], instanceId, undefined),
    ).toEqual({
      [projectId]: { newWorktreesStartFromOrigin: true, providerInstances: {} },
    });
  });
});

describe("project scoped enablement", () => {
  const driver = ProviderDriverKind.make("codex");
  const instanceId = ProviderInstanceId.make("codex");
  const row = { instanceId, driver, explicitInstance: undefined, isDefault: true };
  const first = ProjectId.make("project-a");
  const second = ProjectId.make("project-a-worktree");
  const settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides"> = {
    providerInstances: {},
    projectSettingsOverrides: {
      [second]: { providerInstances: { [instanceId]: { enabled: false } } },
    },
  };

  it("describes every checkout the switch writes and never falls back to the device", () => {
    expect(resolveProviderInstanceEnablement(settings, row, [first, second], true)).toMatchObject({
      enabled: false,
      mixed: true,
      overridden: true,
      projectScoped: true,
    });
    expect(resolveProviderInstanceEnablement(settings, row, [], true)).toMatchObject({
      projectScoped: true,
      projectDenial: "no-checkout",
    });
    expect(resolveProviderInstanceEnablement(settings, row, [first], false)).toMatchObject({
      projectScoped: true,
      projectDenial: "unsupported",
    });
  });

  it("needs settings:write, and more only when the project's entry carries more", () => {
    const session = { authenticated: true, permissions: ["settings:write" as const] };
    expect(canWriteProviderOverride(session, settings, [first, second], instanceId)).toBe(true);
    const withScripts: typeof settings = {
      ...settings,
      projectSettingsOverrides: { [first]: { defaultProjectScripts: [] } },
    };
    expect(canWriteProviderOverride(session, withScripts, [first], instanceId)).toBe(false);
  });
});

describe("remote operate access", () => {
  it("does not treat the old orchestration grant as provider management", () => {
    expect(
      resolveRemoteOperateAccess({
        session: {
          authenticated: true,
          scopes: ["orchestration:operate"],
          auth: { serverUpdateScope: "environment:maintain" },
        },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });

  it("accepts the orchestration grant from a server that predates providers:manage", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:operate"], auth: {} },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
  });
  it("derives access from the environment session's granted scopes", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: [AuthProvidersManageScope] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:read"] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: false },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });
});

const codex = ProviderDriverKind.make("codex");

const policy: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: {
    providers: {
      lockedInstanceFields: {
        [codex]: ["config.binaryPath", "environment.OPENAI_BASE_URL", "environment.HTTPS_PROXY"],
      },
    },
  },
};

describe("managedInstanceLocks", () => {
  it("splits locked instance paths into config keys and environment names", () => {
    const locks = managedInstanceLocks(policy, codex);
    expect(locks && [...locks.configKeys]).toEqual(["binaryPath"]);
    expect(locks && [...locks.environmentNames]).toEqual(["OPENAI_BASE_URL", "HTTPS_PROXY"]);
    expect(locks?.reason).toBe("Managed by Example Corp.");
  });
});

describe("providerInstanceRemovalPrompt", () => {
  const folder = "/state/provider-accounts/x/0f8fad5b-d9cb-469f-a165-70867728950e";
  const variable = (name: string, value: string) => ({ name, value, sensitive: false });
  const asked = (driver: string, extra: object, isDefault = false) =>
    providerInstanceRemovalPrompt({
      instanceId: ProviderInstanceId.make(isDefault ? driver : `${driver}_work`),
      driver: ProviderDriverKind.make(driver),
      explicitInstance: { driver: ProviderDriverKind.make(driver), ...extra },
      isDefault,
    }).consequence;

  it("says the sign-in stays when the account has a folder the server made", () => {
    for (const [driver, extra] of [
      ["claudeAgent", { config: { homePath: folder } }],
      ["codex", { config: { shadowHomePath: folder } }],
      ["opencode", { environment: [variable("XDG_DATA_HOME", `${folder}/data`)] }],
      ["pi", { environment: [variable("PI_CODING_AGENT_DIR", folder)] }],
    ] as const) {
      for (const isDefault of [false, true]) {
        expect(asked(driver, extra, isDefault)).toContain("sign out before you remove");
      }
    }
  });

  it("says to turn an account on first when it is off, since only then it can sign out", () => {
    const config = { homePath: folder };
    expect(asked("claudeAgent", { config, enabled: false })).toContain("turn the account on");
    expect(asked("claudeAgent", { config })).not.toContain("turn the account on");
  });

  it("says nothing of a sign-in for a folder the server did not make", () => {
    expect(asked("claudeAgent", { config: { homePath: "~/.claude-work" } })).not.toContain(
      "sign-in",
    );
    expect(asked("kiro", {})).not.toContain("sign-in");
  });
});

describe("planProviderInstanceRemoval", () => {
  const plan = (driver: string, id: string, isDefault: boolean) =>
    planProviderInstanceRemoval({
      settings: DEFAULT_SERVER_SETTINGS,
      providers: [],
      canWriteSettings: true,
      row: {
        instanceId: ProviderInstanceId.make(id),
        driver: ProviderDriverKind.make(driver),
        explicitInstance: { driver: ProviderDriverKind.make(driver), displayName: "Work" },
        isDefault,
      },
    }).providerInstanceMutation;

  it("turns off a built-in provider that a plain removal would bring straight back", () => {
    expect(plan("codex", "codex", true)).toEqual({
      operation: "upsert",
      instanceId: "codex",
      instance: { driver: "codex", enabled: false },
    });
  });

  it("deletes added accounts and built-in providers that are off by default", () => {
    expect(plan("codex", "codex_work", false)).toEqual({
      operation: "remove",
      instanceId: "codex_work",
    });
    expect(plan("opencode", "opencode", true)).toEqual({
      operation: "remove",
      instanceId: "opencode",
    });
  });
});

it("goes back to the provider's own name and no color, and leaves the other settings", () => {
  const saved = {
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Work",
    accentColor: "#2563eb",
    config: { homePath: "~/.claude-work" },
  };
  const { driver, config } = saved;
  expect(withProviderDisplayName(saved, " Office ")).toEqual({ ...saved, displayName: "Office" });
  expect(withProviderAccentColor(withProviderDisplayName(saved, " "), "")).toEqual({
    driver,
    config,
  });
});
