import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { detectComposerTrigger } from "../../composer-logic";
import { useComposerMenuItems } from "./useComposerMenuItems";

it("offers /model and no /wrapped command", async () => {
  const offered: Array<ReadonlyArray<string>> = [];
  function Probe() {
    const { items } = useComposerMenuItems({
      composerTrigger: detectComposerTrigger("/", 1),
      environmentId: EnvironmentId.make("local"),
      linkedEnvironments: new Map(),
      gitCwd: null,
      activeThreadId: null,
      pullRequestProjectId: null,
      pullRequestRepository: null,
      threadPullRequests: undefined,
      sideChatAvailable: false,
      sideChatDisabledReason: null,
      freshSessionAvailable: false,
      forkAvailable: false,
      secretAvailable: false,
      compactSlashCommandAvailable: false,
      slashCommandAtPromptStart: true,
      selectedProvider: ProviderDriverKind.make("codex"),
      selectedProviderSkills: [],
      selectedProviderSlashCommands: [],
      showSkillsInSlashMenu: false,
      workspaceSkillsScanning: false,
      questionAttachmentTarget: null,
      modelMentions: { instanceEntries: [], modelOptionsByInstance: new Map() },
    });
    offered.push(items.map((item) => item.label));
    return null;
  }
  await using _screen = await render(<Probe />);
  await vi.waitFor(() => expect(offered.at(-1)).toContain("/model"));
  expect(offered.at(-1)).not.toContain("/wrapped");
});
