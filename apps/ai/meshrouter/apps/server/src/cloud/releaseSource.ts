import { CLI_RELEASES_PUBLISHED, NO_CLI_RELEASES_MESSAGE } from "@t3tools/shared/cliRelease";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class NoReleaseSourceError extends Schema.TaggedError<NoReleaseSourceError>()(
  "NoReleaseSourceError",
  {},
) {
  override get message(): string {
    return NO_CLI_RELEASES_MESSAGE;
  }
}

/**
 * Whether a t3 release may be downloaded or reused at all. A mirror only changes where from:
 * it can hold the original project's releases, which would replace MeshRouter. Only tests override this.
 */
export const ReleasesPublished = Context.Reference<boolean>(
  "t3/cloud/releaseSource/ReleasesPublished",
  { defaultValue: () => CLI_RELEASES_PUBLISHED },
);

export const requireReleaseSource = Effect.flatMap(ReleasesPublished, (published) =>
  published ? Effect.void : Effect.fail(new NoReleaseSourceError()),
);
