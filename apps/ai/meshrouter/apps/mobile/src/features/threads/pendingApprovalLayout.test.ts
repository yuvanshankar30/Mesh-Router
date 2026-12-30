import { expect, it } from "vite-plus/test";

import { stacksApprovalAnswers } from "./pendingApprovalLayout";

// The card is 16 from the screen's sides and pads 16: 338 on a 402 pt phone, 311 on a 375 pt one.
const wide = { fontScale: 1, rowWidth: 338 };

it("keeps short labels side by side", () => {
  expect(stacksApprovalAnswers({ ...wide, labelWidths: [34, 36] })).toBe(false);
  expect(stacksApprovalAnswers({ ...wide, labelWidths: [120, 36] })).toBe(false);
});

it("stacks when either label is wider than its half", () => {
  expect(stacksApprovalAnswers({ ...wide, labelWidths: [122, 36] })).toBe(true);
  expect(stacksApprovalAnswers({ ...wide, labelWidths: [34, 122] })).toBe(true);
  // Russian at 1.35x text on the narrow phone.
  expect(stacksApprovalAnswers({ fontScale: 1.35, rowWidth: 311, labelWidths: [108, 108] })).toBe(
    true,
  );
});

it("stacks at large text, also before anything is measured", () => {
  expect(stacksApprovalAnswers({ fontScale: 1.5, rowWidth: 0, labelWidths: [] })).toBe(true);
  expect(stacksApprovalAnswers({ fontScale: 1, rowWidth: 0, labelWidths: [200] })).toBe(false);
});
