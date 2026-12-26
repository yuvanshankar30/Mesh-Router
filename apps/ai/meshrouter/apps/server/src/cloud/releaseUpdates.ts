import { MESHROUTER_USER_DOCS_URL } from "@t3tools/contracts/meshrouterLinks";
import * as Context from "effect/Context";

/**
 * MeshRouter publishes no releases. Every published `t3`, and every runtime a shared `~/.t3` has
 * cached, is T3 Code, so installing one would replace MeshRouter. Only tests turn this on.
 */
export const ReleaseUpdatesEnabled = Context.Reference<boolean>(
  "t3/cloud/releaseUpdates/ReleaseUpdatesEnabled",
  { defaultValue: () => false },
);

export const RELEASE_UPDATES_REFUSAL = `MeshRouter has no published releases, and a published t3 release would replace it with T3 Code. Update MeshRouter from its source instead: ${MESHROUTER_USER_DOCS_URL}/updating.md`;
