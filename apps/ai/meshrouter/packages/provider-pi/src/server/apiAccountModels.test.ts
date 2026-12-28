/** An API account's models in Pi: one provider, and model ids that may carry a slash. */
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { piThinkingSelection } from "./modelCapabilities.ts";
import { findReportedPiModel, piModelSlug } from "./rpc.ts";

it("keeps a vendor/model id whole for an API account, and splits Pi's own providers", () => {
  assert.strictEqual(piModelSlug("meshrouter", "zai-org/GLM-5.4"), "zai-org/GLM-5.4");
  assert.strictEqual(piModelSlug("anthropic", "claude-sonnet-5-6"), "anthropic/claude-sonnet-5-6");
  assert.deepStrictEqual(
    findReportedPiModel("zai-org/GLM-5.4", [{ provider: "meshrouter", id: "zai-org/GLM-5.4" }]),
    { provider: "meshrouter", modelId: "zai-org/GLM-5.4" },
  );
});

it("turns Default into Pi's off", () => {
  const picked = (value: string) =>
    piThinkingSelection({
      instanceId: ProviderInstanceId.make("api-deepseek"),
      model: "deepseek-chat",
      options: [{ id: "thinking", value }],
    });
  assert.strictEqual(picked("default"), "off");
  assert.strictEqual(picked("high"), "high");
});
