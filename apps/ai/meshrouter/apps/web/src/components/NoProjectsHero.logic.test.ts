import { expect, it } from "vite-plus/test";

import { connectionFailures } from "./NoProjectsHero.logic";

const computer = (id: string, phase: "error" | "connected" | "reconnecting", enabled = true) => ({
  id,
  entry: { enabled },
  connection: { phase },
});

it("explains refused computers, and asks for a project only when one is connected", () => {
  const refused = computer("studio", "error");
  expect(connectionFailures([refused])).toEqual({ failed: [refused], allFailed: true });
  expect(connectionFailures([refused, computer("laptop", "connected")])).toEqual({
    failed: [refused],
    allFailed: false,
  });
  expect(connectionFailures([computer("laptop", "reconnecting")]).allFailed).toBe(false);
  expect(connectionFailures([computer("old", "error", false)]).allFailed).toBe(false);
});
