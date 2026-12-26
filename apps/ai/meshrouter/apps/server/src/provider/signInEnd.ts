import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

/** When a sign-in stops working. Holds no token, so it is safe to log or send. */
export interface SignInEnd {
  readonly endsAtMs: number;
  /** False when it has no renewal key, as when it was copied from another computer. */
  readonly renews: boolean;
}

// Claude can end a sign-in up to three days before its latest end, so this leaves time after that.
const WARN_BEFORE_RENEWING_MS = Duration.toMillis("7 days");
const WARN_BEFORE_FIXED_MS = Duration.toMillis("1 day");
const RECHECK_EVERY = "5 minutes";

const ClaudeCredentials = Schema.fromJsonString(
  Schema.Struct({
    claudeAiOauth: Schema.optional(
      Schema.Struct({
        expiresAt: Schema.optional(Schema.NullOr(Schema.Number)),
        refreshToken: Schema.optional(Schema.Unknown),
        refreshTokenExpiresAt: Schema.optional(Schema.NullOr(Schema.Number)),
      }),
    ),
  }),
);
const ClaudeAuthStatus = Schema.fromJsonString(
  Schema.Struct({ loginExpiresAt: Schema.optional(Schema.NullOr(Schema.String)) }),
);
const CodexAuth = Schema.fromJsonString(
  Schema.Struct({
    tokens: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          access_token: Schema.optional(Schema.String),
          refresh_token: Schema.optional(Schema.Unknown),
        }),
      ),
    ),
  }),
);
const TokenClaims = Schema.fromJsonString(Schema.Struct({ exp: Schema.Number }));

/** Undefined when Claude keeps the sign-in elsewhere, or it renews itself with no known end. */
export const readClaudeSignInEnd = Effect.fn("signInEnd.readClaude")(
  function* (
    configDir: string,
  ): Effect.fn.Return<SignInEnd | undefined, unknown, FileSystem.FileSystem | Path.Path> {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { claudeAiOauth: login } = yield* fs
      .readFileString(path.join(configDir, ".credentials.json"))
      .pipe(Effect.flatMap(Schema.decodeEffect(ClaudeCredentials)));
    const renews = Boolean(login?.refreshToken);
    const endsAtMs = renews ? login?.refreshTokenExpiresAt : login?.expiresAt;
    return endsAtMs ? { endsAtMs, renews } : undefined;
  },
  Effect.orElseSucceed(() => undefined),
);

/** Reads `claude auth status --json`, which knows the end of a sign-in kept in the macOS Keychain. */
export const parseClaudeAuthStatusEnd = (stdout: string) =>
  Schema.decodeEffect(ClaudeAuthStatus)(stdout).pipe(
    Effect.map(({ loginExpiresAt }): SignInEnd | undefined => {
      const endsAtMs = Date.parse(loginExpiresAt ?? "");
      return Number.isNaN(endsAtMs) ? undefined : { endsAtMs, renews: true };
    }),
    Effect.orElseSucceed(() => undefined),
  );

/** Codex gives no end for a sign-in that can renew itself, so only a copied one has an answer. */
export const readCodexSignInEnd = Effect.fn("signInEnd.readCodex")(
  function* (
    codexHome: string,
  ): Effect.fn.Return<SignInEnd | undefined, unknown, FileSystem.FileSystem | Path.Path> {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { tokens } = yield* fs
      .readFileString(path.join(codexHome, "auth.json"))
      .pipe(Effect.flatMap(Schema.decodeEffect(CodexAuth)));
    if (!tokens?.access_token || tokens.refresh_token) return undefined;
    const claims = Buffer.from(tokens.access_token.split(".")[1] ?? "", "base64url").toString();
    const { exp } = yield* Schema.decodeEffect(TokenClaims)(claims);
    return { endsAtMs: exp * 1000, renews: false };
  },
  Effect.orElseSucceed(() => undefined),
);

/** The warning to show now, or undefined while the end is unknown or far away. */
export function signInEndWarning(end: SignInEnd | undefined, nowMs: number) {
  if (!end) return undefined;
  if (end.endsAtMs - nowMs > (end.renews ? WARN_BEFORE_RENEWING_MS : WARN_BEFORE_FIXED_MS)) {
    return undefined;
  }
  const endsAt = DateTime.formatIso(DateTime.makeUnsafe(end.endsAtMs));
  const time = `${endsAt.slice(0, 16).replace("T", " ")} UTC`;
  const signIn = end.renews ? "This sign-in" : "This sign-in can't renew itself and";
  return {
    endsAt,
    message:
      end.endsAtMs <= nowMs
        ? `This sign-in ended at ${time}. Sign in again on that computer.`
        : `${signIn} ends by ${time}. Sign in again on that computer before then.`,
  };
}

/** Sign-ins billed to a subscription. The others never use the saved sign-in. */
const NOT_A_SUBSCRIPTION = new Set(["apiKey", "customEndpoint", "bedrock", "cloudProvider"]);

/**
 * Adds the warning to an instance's checks and checks again when the answer changes. A healthy
 * Codex is not probed on the interval, so without this its warning would wait for a restart.
 */
export const makeSignInEndWatch = (options: {
  readonly read: Effect.Effect<SignInEnd | undefined>;
  /** False when a read starts a program: only the time is then checked between provider checks. */
  readonly rereads: boolean;
}) => {
  let end: SignInEnd | undefined;
  let shown: string | undefined;
  const warning = Effect.map(DateTime.now, (now) =>
    signInEndWarning(end, DateTime.toEpochMillis(now)),
  );
  const read = Effect.map(options.read, (next) => {
    end = next;
  });
  return {
    stamp: Effect.fn("signInEnd.stamp")(function* (provider: ServerProvider) {
      yield* read;
      const current = yield* warning;
      shown = current?.message;
      return current &&
        provider.status === "ready" &&
        provider.auth.type !== undefined &&
        !NOT_A_SUBSCRIPTION.has(provider.auth.type)
        ? {
            ...provider,
            auth: { ...provider.auth, signInEndsAt: current.endsAt },
            message: current.message,
          }
        : provider;
    }),
    watch: (refresh: Effect.Effect<unknown>) =>
      (options.rereads ? read : Effect.void).pipe(
        Effect.andThen(warning),
        Effect.flatMap((current) => (current?.message === shown ? Effect.void : refresh)),
        Effect.ignoreCause({ log: true }),
        Effect.schedule(Schedule.spaced(RECHECK_EVERY)),
      ),
  };
};
