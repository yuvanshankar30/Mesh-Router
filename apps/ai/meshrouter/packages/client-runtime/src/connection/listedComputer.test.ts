import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import { pairAskingFirst } from "./listedComputer.ts";
import { ListedComputerError } from "./model.ts";

const listed = (id: string) =>
  AsyncResult.failure<EnvironmentId, ListedComputerError>(
    Cause.fail(
      new ListedComputerError({
        environmentId: EnvironmentId.make(id),
        detail: `${id}?`,
        i18nMessage: [`${id}?`],
      }),
    ),
  );
const paired = AsyncResult.success<EnvironmentId, ListedComputerError>(EnvironmentId.make("desk"));

it("pairs at once when nothing is taken over", async () => {
  const pair = vi.fn(async () => paired);
  const ask = vi.fn(async () => true);
  expect(await pairAskingFirst(pair, ask)).toBe(paired);
  expect(pair).toHaveBeenCalledExactlyOnceWith();
  expect(ask).not.toHaveBeenCalled();
});

it("stops after a no", async () => {
  const pair = vi.fn(async (_replaceListed?: EnvironmentId) => listed("desk"));
  expect(await pairAskingFirst(pair, async () => false)).toBeNull();
  expect(pair).toHaveBeenCalledTimes(1);
});

it("asks again when the address then claims to be another computer", async () => {
  const pair = vi
    .fn<(replaceListed?: EnvironmentId) => Promise<typeof paired | ReturnType<typeof listed>>>()
    .mockResolvedValueOnce(listed("desk"))
    .mockResolvedValueOnce(listed("studio"))
    .mockResolvedValueOnce(paired);
  const asked: Array<string> = [];
  const ask = async (error: ListedComputerError) => asked.push(error.environmentId) > 0;
  expect(await pairAskingFirst(pair, ask)).toBe(paired);
  expect(asked).toEqual(["desk", "studio"]);
  expect(pair.mock.calls).toEqual([[], ["desk"], ["studio"]]);
});
