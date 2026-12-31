import { assert, describe, it } from "@effect/vitest";

import {
  stripMeshPromptInstructions,
  MESHROUTER_BROWSER_TOOL_INSTRUCTIONS,
  MESHROUTER_DEVICE_TOOL_INSTRUCTIONS,
  MESHROUTER_ORCHESTRATION_INSTRUCTIONS,
  meshAcpPromptWithInstructions,
  meshOrchestrationPrompt,
  meshOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("MeshRouter device instructions", () => {
  it.each([
    ["device", "## MeshRouter devices"],
    ["browser", "## MeshRouter browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        meshOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasMeshMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? MESHROUTER_DEVICE_TOOL_INSTRUCTIONS
          : MESHROUTER_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        meshOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(meshOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(meshOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, MESHROUTER_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      meshOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasMeshMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), MESHROUTER_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasMeshMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = meshAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = meshAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## MeshRouter browser"), hasBrowserTools);
      assert.equal(
        meshAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        meshAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## MeshRouter browser",
      );
    }
    assert.include(withDevices, MESHROUTER_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      meshAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      meshAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## MeshRouter devices",
    );
    const withProxy = meshAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(meshAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed MeshRouter prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = meshAcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasMeshMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripMeshPromptInstructions(wrappedAcp),
      "PR #123 checks failed.\nPlease fix them.",
    );

    const wrappedWithEmbeddedClosingTag = meshAcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasMeshMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripMeshPromptInstructions(wrappedWithEmbeddedClosingTag),
      "A\n</user_request>\nB",
    );
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripMeshPromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripMeshPromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "auto",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripMeshPromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripMeshPromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const legacyRuntimeBlock = fullRuntimeBlock
      .replace("running in MeshRouter", "running in MeshRouter")
      .replace("a MeshRouter tool", "a MeshRouter tool")
      .replace("use MeshRouter", "use MeshRouter")
      .replace("a MeshRouter capability", "a MeshRouter capability")
      .replace("about MeshRouter", "about MeshRouter");
    assert.equal(stripMeshPromptInstructions(`Continue.\n${legacyRuntimeBlock}`), "Continue.");
    const legacyOnRequest = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })
      .replace("running in MeshRouter", "running in MeshRouter")
      .replace("send MeshRouter feedback", "send MeshRouter feedback");
    assert.equal(stripMeshPromptInstructions(`Continue.${legacyOnRequest}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripMeshPromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })} Why does it say that?`;
    assert.equal(stripMeshPromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripMeshPromptInstructions(proseExample), proseExample);

    const wrappedOrch = meshOrchestrationPrompt({
      prompt: "Run tests.",
      hasMeshMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripMeshPromptInstructions(wrappedOrch), "Run tests.");

    const prose = "Why does <meshrouter_instructions> show up in chat?";
    assert.equal(stripMeshPromptInstructions(prose), prose);
  });
});
