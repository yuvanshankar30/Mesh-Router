import { expect, it, vi } from "vite-plus/test";

import { loadFace, presentationFace } from "./fonts";

it("sends the site's cookie with every font request, since the sign-in gate needs it", async () => {
  using request = vi.spyOn(globalThis, "fetch");
  const bytes = await loadFace(presentationFace("Arial", false, false));
  expect(bytes.byteLength).toBeGreaterThan(0);
  const asked = request.mock.calls.map(([url, init]) => ({
    decoder: String(url).includes("fontpack"),
    credentials: init?.credentials ?? "same-origin",
  }));
  expect(asked.some(({ decoder }) => decoder)).toBe(true);
  expect(asked.filter(({ credentials }) => credentials !== "same-origin")).toEqual([]);
});
