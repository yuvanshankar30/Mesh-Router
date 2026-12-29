import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { threadRowStatusWord } from "./threadRowStatusWords";

describe("threadRowStatusWord", () => {
  const word = (status: Parameters<typeof threadRowStatusWord>[0]) => {
    const label = threadRowStatusWord(status);
    return label === null ? null : mSource(label);
  };

  it("names the statuses that share an orange or red dot", () => {
    expect((["approval", "input", "limited", "failed"] as const).map(word)).toEqual([
      "Approval",
      "Input",
      "Limited",
      "Failed",
    ]);
  });

  it("leaves idle, working and other rows with only their dot", () => {
    expect(
      (
        [
          "action",
          "request",
          "preparing",
          "working",
          "waiting",
          "ready",
          "connecting",
          "reconnecting",
          "offline",
        ] as const
      ).map(word),
    ).toEqual(Array.from({ length: 9 }, () => null));
  });
});
