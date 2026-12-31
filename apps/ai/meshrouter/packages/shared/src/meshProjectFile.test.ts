import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { MeshProjectFileFromJson } from "./meshProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(MeshProjectFileFromJson);

describe("MeshProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", "stopOnSettle": true, },
      ],
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev", stopOnSettle: true });
  });
});
