import { CLI_RELEASES_PUBLISHED, NO_CLI_RELEASES_MESSAGE } from "@meshrouter/shared/cliRelease";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as CliError from "effect/cli/CliError";

/** The script in this repository that keeps a MeshRouter built from source running. */
const serviceScript = (platform: string): string =>
  platform === "win32"
    ? "powershell -ExecutionPolicy Bypass -File apps\\ai\\ops\\windows\\meshrouter.ps1"
    : `apps/ai/ops/${platform === "darwin" ? "mac" : "linux"}/meshrouter.sh`;

export class NoReleaseSourceError extends Schema.TaggedError<NoReleaseSourceError>()(
  "NoReleaseSourceError",
  {
    /** The computer's platform, when a background service was asked for. */
    servicePlatform: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return this.servicePlatform === undefined
      ? NO_CLI_RELEASES_MESSAGE
      : `MeshRouter has no downloads yet. To keep it running in the background, run ${serviceScript(this.servicePlatform)} install in your MeshRouter folder.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

/**
 * Whether a meshrouter release may be downloaded or reused at all. A mirror only changes where from:
 * it can hold the original project's releases, which would replace MeshRouter. Only tests override this.
 */
export const ReleasesPublished = Context.Reference<boolean>(
  "meshrouter/cloud/releaseSource/ReleasesPublished",
  { defaultValue: () => CLI_RELEASES_PUBLISHED },
);

export const requireReleaseSource = Effect.flatMap(ReleasesPublished, (published) =>
  published ? Effect.void : Effect.fail(new NoReleaseSourceError()),
);

/** The background service runs a downloaded release; without one, a script does its job. */
export const requireServiceRelease = Effect.gen(function* () {
  if (yield* ReleasesPublished) return;
  return yield* new NoReleaseSourceError({ servicePlatform: yield* HostProcess.Platform });
});
