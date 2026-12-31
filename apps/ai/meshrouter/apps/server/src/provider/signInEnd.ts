import type { ServerProvider, ServerProviderSignInEnd } from "@meshrouter/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

/** When a sign-in stops working. Holds no token, so it is safe to log or send. */
export interface SignInEnd {
  readonly endsAtMs?: number;
  /** False when it has no renewal key, as when it was copied from another computer. */
  readonly renews: boolean;
}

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
  Schema.Struct({
    loggedIn: Schema.optional(Schema.Boolean),
    loginExpiresAt: Schema.optional(Schema.NullOr(Schema.String)),
  }),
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
const decodeClaudeCredentials = Schema.decodeEffect(ClaudeCredentials);
const decodeClaudeAuthStatus = Schema.decodeEffect(ClaudeAuthStatus);
const decodeCodexAuth = Schema.decodeEffect(CodexAuth);
const decodeTokenClaims = Schema.decodeEffect(TokenClaims);

/** Reads expiry and renewal metadata from a file-backed Claude sign-in. */
export const readClaudeSignInEnd = Effect.fn("signInEnd.readClaude")(
  function* (
    configDir: string,
  ): Effect.fn.Return<SignInEnd | undefined, unknown, FileSystem.FileSystem | Path.Path> {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { claudeAiOauth: login } = yield* fs
      .readFileString(path.join(configDir, ".credentials.json"))
      .pipe(Effect.flatMap(decodeClaudeCredentials));
    const renews = Boolean(login?.refreshToken);
    const endsAtMs = renews ? login?.refreshTokenExpiresAt : login?.expiresAt;
    return endsAtMs != null && Option.isSome(DateTime.make(endsAtMs))
      ? { endsAtMs, renews }
      : renews
        ? { renews }
        : undefined;
  },
  Effect.orElseSucceed(() => undefined),
);

// On macOS, loginExpiresAt describes the sign-in stored in the Keychain.
// It is distinct from the short-lived access token expiry.
export const parseClaudeAuthStatusEnd = (stdout: string) =>
  decodeClaudeAuthStatus(stdout).pipe(
    Effect.map(({ loggedIn, loginExpiresAt }): SignInEnd | undefined => {
      if (loggedIn === false || !loginExpiresAt) return undefined;
      return Option.map(DateTime.make(loginExpiresAt), (date) => ({
        endsAtMs: DateTime.toEpochMillis(date),
        renews: true,
      })).pipe(Option.getOrUndefined);
    }),
    Effect.orElseSucceed(() => undefined),
  );

export function selectClaudeSignInEnd<E, R, RFile>(input: {
  readonly inKeychain: boolean;
  readonly environmentToken: string | undefined;
  readonly readAuthStatus: Effect.Effect<string, E, R>;
  readonly readCredentials: Effect.Effect<SignInEnd | undefined, never, RFile>;
}): Effect.Effect<SignInEnd | undefined, never, R | RFile> {
  if (input.environmentToken?.trim()) return Effect.undefined;
  return input.inKeychain
    ? input.readAuthStatus.pipe(
        Effect.flatMap(parseClaudeAuthStatusEnd),
        Effect.orElseSucceed(() => undefined),
      )
    : input.readCredentials;
}

/** Codex gives no end for a sign-in that can renew itself, so only a copied one has an answer. */
export const readCodexSignInEnd = Effect.fn("signInEnd.readCodex")(
  function* (
    codexHome: string,
  ): Effect.fn.Return<SignInEnd | undefined, unknown, FileSystem.FileSystem | Path.Path> {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { tokens } = yield* fs
      .readFileString(path.join(codexHome, "auth.json"))
      .pipe(Effect.flatMap(decodeCodexAuth));
    if (tokens?.refresh_token) return { renews: true };
    if (!tokens?.access_token) return undefined;
    const claims = Buffer.from(tokens.access_token.split(".")[1] ?? "", "base64url").toString();
    const { exp } = yield* decodeTokenClaims(claims);
    return codexSignInEnd({ expiresAt: exp * 1000, refreshToken: null });
  },
  Effect.orElseSucceed(() => undefined),
);

export function codexSignInEnd(record: {
  readonly expiresAt: number;
  readonly refreshToken: string | null;
}): SignInEnd | undefined {
  if (record.refreshToken) return { renews: true };
  return Option.isSome(DateTime.make(record.expiresAt))
    ? { endsAtMs: record.expiresAt, renews: false }
    : undefined;
}

export function describeSignInEnd(
  end: SignInEnd | undefined,
  nowMs: number,
): ServerProviderSignInEnd {
  if (end?.endsAtMs === undefined) return { reason: end?.renews ? "renews" : "unknown" };
  const remaining = end.endsAtMs - nowMs;
  const threshold = end.renews ? WARN_BEFORE_RENEWING_MS : WARN_BEFORE_FIXED_MS;
  return {
    reason:
      remaining <= 0
        ? "expired"
        : remaining > threshold
          ? "scheduled"
          : end.renews
            ? "ending"
            : "cannotRenew",
    endsAt: DateTime.formatIso(DateTime.makeUnsafe(end.endsAtMs)),
  };
}

const NOT_A_SUBSCRIPTION = new Set([
  "apiKey",
  "customEndpoint",
  "bedrock",
  "amazonBedrock",
  "cloudProvider",
]);

export const makeSignInEndWatch = (options: {
  readonly read: Effect.Effect<SignInEnd | undefined>;
  readonly access?: Effect.Effect<boolean>;
  /** False when a read starts a program: only the time is checked between provider checks. */
  readonly rereads: boolean;
}) => {
  const access = options.access ?? Effect.succeed(true);
  let hadAccess = false;
  let lastEnd: SignInEnd | undefined;
  let shown: ServerProviderSignInEnd | undefined;
  const describe = (end: SignInEnd | undefined) =>
    Effect.map(DateTime.now, (now) => describeSignInEnd(end, DateTime.toEpochMillis(now)));

  return {
    stamp: Effect.fn("signInEnd.stamp")(function* (
      provider: ServerProvider,
      read: Effect.Effect<SignInEnd | undefined> = options.read,
    ) {
      if (
        !provider.enabled ||
        provider.auth.status !== "authenticated" ||
        NOT_A_SUBSCRIPTION.has(provider.auth.type ?? "")
      ) {
        shown = undefined;
        lastEnd = undefined;
        return provider;
      }
      const allowed = yield* access;
      const end = allowed ? yield* read : undefined;
      const signInEnd = allowed ? yield* describe(end) : { reason: "needsUsageAccess" as const };
      hadAccess = allowed;
      lastEnd = end;
      shown = signInEnd;
      return { ...provider, auth: { ...provider.auth, signInEnd } };
    }),
    watch: Effect.fn("signInEnd.watch")(
      function* (refresh: Effect.Effect<unknown>) {
        if (!shown) return;
        const allowed = yield* access;
        if (allowed !== hadAccess) {
          yield* refresh;
          return;
        }
        if (!allowed) return;
        const end = options.rereads ? yield* options.read : lastEnd;
        const current = yield* describe(end);
        if (
          shown &&
          (current.reason !== shown.reason ||
            ("endsAt" in current ? current.endsAt : undefined) !==
              ("endsAt" in shown ? shown.endsAt : undefined))
        ) {
          yield* refresh;
        }
      },
      Effect.schedule(Schedule.spaced(RECHECK_EVERY)),
    ),
  };
};
