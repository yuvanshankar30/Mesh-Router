import { describe, expect, it } from "vite-plus/test";

import { contextChipPresentation } from "./composerChipPresentation";

describe("context chips", () => {
  it("takes no color of its own for any kind of context", () => {
    const kinds = [
      "image",
      "file",
      "mention",
      "terminal",
      "element",
      "preview-annotation",
      "review-comment",
      "citation",
      "pull-request",
      "skill",
      "thread",
      "secret",
      "environment",
      "response",
    ];
    for (const kind of kinds) expect(contextChipPresentation(kind).accent, kind).toBeUndefined();
  });

  it("tells pull request states apart by glyph, not by color", () => {
    const states = [
      { state: "open" },
      { state: "open", isDraft: true },
      { state: "merged" },
      { state: "closed" },
    ].map((pullRequest) => contextChipPresentation("pull-request", { pullRequest }));
    expect(states.map((chip) => chip.accent)).toEqual([undefined, undefined, undefined, undefined]);
    expect(new Set(states.map((chip) => chip.icon)).size).toBe(4);
  });
});
