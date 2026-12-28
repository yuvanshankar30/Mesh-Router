import { expect, it } from "vite-plus/test";

import { createCodeScan } from "./codeScan";

it("does not open the camera when permission is refused", async () => {
  await expect(createCodeScan().open(async () => ({ granted: false }))).resolves.toBe("noCamera");
});

it("reports a camera that cannot be asked for", async () => {
  await expect(createCodeScan().open(() => Promise.reject(new Error("no camera")))).resolves.toBe(
    "noCamera",
  );
});

it("ignores the camera after Cancel or Paste code", async () => {
  const scan = createCodeScan();
  await scan.open(async () => ({ granted: true }));
  scan.first(); // Cancel
  const problems: string[] = [];
  if (scan.first()) problems.push("noCamera");
  expect(problems).toEqual([]);
});

it("takes one code from each look", async () => {
  const scan = createCodeScan();
  const granted = async () => ({ granted: true });
  await expect(scan.open(granted)).resolves.toBeNull();
  expect([scan.first(), scan.first()]).toEqual([true, false]);
  await scan.open(granted);
  expect(scan.first()).toBe(true);
});
