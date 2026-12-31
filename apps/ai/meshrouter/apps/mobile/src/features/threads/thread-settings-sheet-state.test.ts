import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import type { ProviderOptionSelection } from "@meshrouter/contracts/model";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { getProviderOptionDescriptors } from "@meshrouter/shared/model";

import type { ServerConfig, ServerProvider } from "@meshrouter/contracts/server";
import { mSource } from "gt-react-native";
import { pickerAccounts, type ModelOption } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { modelOptionMemoryAtom } from "../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import {
  accountUsageLine,
  canCommitPendingModel,
  chosenModelName,
  initialModelScroll,
  pickerCatalog,
  pendingModelAfterPress,
} from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    slug: model,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  appAtomRegistry.set(modelOptionMemoryAtom, {});
});

describe("thread settings sheet state", () => {
  it("excludes a retired selection from the visible favorites", () => {
    const retired = { ...modelOption("old"), isRetired: true };
    expect(
      pickerCatalog(
        [{ providerKey: "codex", providerLabel: "Codex", models: [retired, modelOption("new")] }],
        [],
        undefined,
        new Map(),
        [{ instanceId: retired.selection.instanceId, slug: retired.slug }],
      ).rows,
    ).toEqual([]);
  });

  it("keeps a signed-out account's star on the usable account without offering the signed-out login", () => {
    const model = modelOption("new");
    const work = ProviderInstanceId.make("work");
    const config = {
      providers: [model.selection.instanceId, work].map((instanceId) => ({
        instanceId,
        driver: "codex",
        installed: true,
        enabled: true,
        status: "ready",
        auth: { status: instanceId === work ? "unauthenticated" : "authenticated" },
      })),
    } as unknown as ServerConfig;
    const catalog = pickerCatalog(
      [{ providerKey: "codex", providerLabel: "Codex", models: [model] }],
      pickerAccounts(config, null),
      work,
      new Map(),
      [{ instanceId: work, slug: model.slug }],
    );
    expect(catalog.providers).toHaveLength(1);
    expect(catalog.providers[0]?.accounts.map((entry) => entry.selectable)).toEqual([true, false]);
    expect(catalog.providers[0]?.target.instanceId).toBe(model.selection.instanceId);
    expect(catalog.rows.map((row) => row.option)).toEqual([model]);
    expect(catalog.keys.has(model.key)).toBe(true);
  });

  it("restores remembered options when switching models", () => {
    const remembered = [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ];
    const pressed = modelOption("gpt-other");
    rememberModelOptions({ ...pressed.selection, options: remembered });

    const pending = pendingModelAfterPress({
      pressed,
      pressedIsApplied: false,
      restoreSelection: withRememberedModelOptions,
    });

    expect(pending?.selection).toEqual({ ...pressed.selection, options: remembered });
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual(
      remembered,
    );
    expect(pending?.selection).toEqual(withRememberedModelOptions(pressed.selection));
  });

  it("cannot select a model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitPendingModel(pending, [group])).toBe(true);
    expect(canCommitPendingModel(pending, [])).toBe(false);
    expect(
      canCommitPendingModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });
});

describe("the model sheet", () => {
  const rows = [
    { kind: "header" },
    { kind: "model", chosen: false },
    { kind: "model", chosen: true },
  ];
  const chosen = (row: { readonly kind: string; readonly chosen?: boolean }) => row.chosen === true;

  it("opens with the chosen model in the middle, and at the top otherwise", () => {
    expect(initialModelScroll(rows, chosen, false)).toEqual({ index: 2, viewPosition: 0.5 });
    expect(initialModelScroll(rows, chosen, true)).toBeUndefined();
    expect(initialModelScroll(rows, () => false, false)).toBeUndefined();
    expect(initialModelScroll([{ kind: "model", chosen: true }], chosen, false)).toBeUndefined();
  });

  it("names the chosen model by its short name, then its label, then its id", () => {
    const selected = { model: "example-model-1" };
    expect(chosenModelName({ shortName: "One", label: "Example One" }, selected)).toBe("One");
    expect(chosenModelName({ label: "Example One" }, selected)).toBe("Example One");
    expect(chosenModelName(null, selected)).toBe("example-model-1");
    expect(chosenModelName(null, null)).toBeUndefined();
  });

  const account = (windows: ReadonlyArray<Record<string, unknown>>) =>
    ({
      driver: "claudeAgent",
      models: [],
      usageLimits: { windows },
    }) as unknown as ServerProvider;
  const session = { id: "five_hour", kind: "session", label: "5-hour", usedPercent: 20 };
  const weekly = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 38 };
  const scoped = {
    id: "seven_day_example",
    kind: "weekly",
    label: "Weekly Example",
    modelIds: ["example"],
    usedPercent: 90,
  };
  const line = (windows: ReadonlyArray<Record<string, unknown>>, showUsed = false) =>
    accountUsageLine(account(windows), null, 0, showUsed, mSource);

  it("shows both allowances of an account on one line", () => {
    expect(line([weekly, session, scoped])).toBe("5-hour 80% left · Weekly 62% left");
    expect(line([weekly, session], true)).toBe("5-hour 20% used · Weekly 38% used");
  });

  it("shows nothing left of the 5-hour allowance once the week is used up", () => {
    expect(line([session, { ...weekly, usedPercent: 100 }])).toBe(
      "5-hour 0% left · Weekly 0% left",
    );
  });

  it("leaves a missing side out, and falls back to the tightest allowance", () => {
    expect(accountUsageLine(account([session, scoped]), "example", 0, false, mSource)).toBe(
      "5-hour 80% left · Weekly Example 10% left",
    );
    expect(accountUsageLine(account([session, scoped]), "other", 0, false, mSource)).toBe(
      "5-hour 80% left",
    );
    expect(line([weekly])).toBe("Weekly 62% left");
    expect(line([{ id: "monthly", kind: "monthly", label: "Monthly", usedPercent: 10 }])).toBe(
      "90% left",
    );
    expect(line([])).toBeUndefined();
    expect(accountUsageLine({} as ServerProvider, null, 0, false, mSource)).toBeUndefined();
  });
});
