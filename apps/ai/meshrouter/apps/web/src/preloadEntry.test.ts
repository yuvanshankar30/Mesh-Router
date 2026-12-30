import { expect, it } from "vite-plus/test";

import { entryPreloadTags } from "../vite/preloadEntry";

const chunk = (
  fileName: string,
  imports: ReadonlyArray<string> = [],
  css: ReadonlyArray<string> = [],
  facadeModuleId: string | null = null,
) => ({
  type: "chunk" as const,
  fileName,
  imports,
  facadeModuleId,
  viteMetadata: { importedCss: new Set(css) },
});

it("names the app's script and everything it imports, and nothing loaded later", () => {
  const bundle = Object.fromEntries(
    [
      chunk("assets/index.js", [], [], "/app/index.html"),
      chunk("assets/main.js", ["assets/shared.js"], [], "/app/src/main.tsx"),
      chunk("assets/shared.js", ["assets/base.js"], ["assets/shared.css"]),
      chunk("assets/base.js"),
      chunk("assets/terminal.js", ["assets/base.js"]),
    ].map((file) => [file.fileName, file]),
  );

  const tags = entryPreloadTags(bundle, "/src/main.tsx", "/");

  expect(tags.map((tag) => [tag.attrs?.rel, tag.attrs?.href])).toEqual([
    ["preload", "/assets/shared.css"],
    ["modulepreload", "/assets/main.js"],
    ["modulepreload", "/assets/shared.js"],
    ["modulepreload", "/assets/base.js"],
  ]);
  expect(tags.every((tag) => tag.attrs?.crossorigin === true)).toBe(true);
});
