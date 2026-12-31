import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import {
  accountFavoriteChanges,
  favoriteRowTarget,
  groupFavoriteModels,
} from "./modelPickerAccounts.ts";

const id = ProviderInstanceId.make;
const [one, two, other] = [id("claude"), id("claude_2"), id("codex")];

it("shows a starred model once and opens it on an account that can run it", () => {
  const models = [
    { instanceId: one, slug: "opus" },
    { instanceId: two, slug: "opus" },
    { instanceId: other, slug: "opus" },
  ];
  const saved = new Set([`${two}:opus`]);
  const { keys, rows } = groupFavoriteModels(
    models,
    [
      { key: "claude", accounts: [{ instanceId: one }, { instanceId: two }] },
      { key: "codex", accounts: [{ instanceId: other }] },
    ],
    saved,
  );
  expect([...keys]).toEqual([`${one}:opus`, `${two}:opus`]);
  expect(rows).toEqual([{ groupKey: "claude", models: models.slice(0, 2) }]);

  const open = (activeId: ProviderInstanceId, lastId?: ProviderInstanceId, off?: string) =>
    favoriteRowTarget(rows[0]!.models, {
      activeId,
      lastId,
      savedKeys: saved,
      usable: (model) => model.instanceId !== off,
    }).instanceId;
  expect(open(one, two)).toBe(one);
  expect(open(other, one)).toBe(one);
  expect(open(other)).toBe(two);
  expect(open(other, two, two)).toBe(one);
});

it("keeps a star saved by an account that is signed out", () => {
  const models = [{ instanceId: one, slug: "opus" }];
  const { keys, rows } = groupFavoriteModels(
    models,
    [{ key: "claude", accounts: [{ instanceId: one }, { instanceId: two }] }],
    new Set([`${two}:opus`]),
  );
  expect([...keys]).toEqual([`${one}:opus`]);
  expect(rows).toEqual([{ groupKey: "claude", models }]);
});

it("clears a star from every account that saved it", () => {
  const favorites = [
    { provider: one, model: "opus" },
    { provider: two, model: "opus" },
  ];
  expect(
    accountFavoriteChanges([], favorites, { provider: one, model: "opus" }, [one, two], false),
  ).toEqual(favorites.map((favorite) => ({ ...favorite, favorite: false })));
});
