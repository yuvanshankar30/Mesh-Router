import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import {
  makeSignInEndWatch,
  parseClaudeAuthStatusEnd,
  readClaudeSignInEnd,
  readCodexSignInEnd,
  selectClaudeSignInEnd,
  describeSignInEnd,
  codexSignInEnd,
  type SignInEnd,
} from "./signInEnd.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("claude_work"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", type: "max" },
  checkedAt: "2026-12-26T00:00:00Z",
  models: [],
  skills: [],
  slashCommands: [],
};

const inFolder = <A, E>(
  file: string,
  content: unknown,
  read: (folder: string) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(
      path.join(folder, file),
      typeof content === "string" ? content : JSON.stringify(content),
    );
    return yield* read(folder);
  });

it.layer(NodeServices.layer)("signInEnd", (it) => {
  it.effect("reads when each kind of sign-in ends, and never its token", () =>
    Effect.gen(function* () {
      const claude = (login: object) =>
        inFolder(".credentials.json", { claudeAiOauth: login }, readClaudeSignInEnd);
      const access = { accessToken: "made-up", expiresAt: 5 * HOUR };
      expect(yield* claude(access)).toEqual({ endsAtMs: 5 * HOUR, renews: false });
      expect(
        yield* claude({ ...access, refreshToken: "made-up", refreshTokenExpiresAt: 30 * DAY }),
      ).toEqual({ endsAtMs: 30 * DAY, renews: true });
      // It renews itself, so the access token's end says nothing.
      expect(yield* claude({ ...access, refreshToken: "made-up" })).toEqual({ renews: true });
      expect(yield* inFolder(".credentials.json", "not json", readClaudeSignInEnd)).toBeUndefined();
      expect(yield* readClaudeSignInEnd("/no/such/folder")).toBeUndefined();

      const token = `h.${Buffer.from(JSON.stringify({ exp: 7200 })).toString("base64url")}.s`;
      const codex = (refresh_token: string) =>
        inFolder(
          "auth.json",
          { tokens: { access_token: token, refresh_token } },
          readCodexSignInEnd,
        );
      expect(yield* codex("")).toEqual({ endsAtMs: 2 * HOUR, renews: false });
      expect(yield* codex("made-up")).toEqual({ renews: true });

      expect(
        yield* parseClaudeAuthStatusEnd(
          '{"loggedIn":true,"loginExpiresAt":"1970-01-02T00:00:00Z"}',
        ),
      ).toEqual({ endsAtMs: DAY, renews: true });
      expect(yield* parseClaudeAuthStatusEnd('{"loggedIn":true}')).toBeUndefined();
      expect(
        yield* parseClaudeAuthStatusEnd(
          '{"loggedIn":false,"loginExpiresAt":"1970-01-02T00:00:00Z"}',
        ),
      ).toBeUndefined();
      expect(yield* parseClaudeAuthStatusEnd('{"loginExpiresAt":null}')).toBeUndefined();
    }),
  );

  it.effect("selects the Mac status, a local file, or neither for an environment token", () =>
    Effect.gen(function* () {
      const readAuthStatus = Effect.succeed(
        '{"loggedIn":true,"loginExpiresAt":"1970-01-02T00:00:00Z"}',
      );
      const readCredentials = inFolder(
        ".credentials.json",
        { claudeAiOauth: { expiresAt: HOUR } },
        readClaudeSignInEnd,
      ).pipe(Effect.orDie);
      const neverRead = Effect.die("Unexpected sign-in read");
      expect(
        yield* selectClaudeSignInEnd({
          inKeychain: true,
          environmentToken: undefined,
          readAuthStatus,
          readCredentials: neverRead,
        }),
      ).toEqual({ endsAtMs: DAY, renews: true });
      expect(
        yield* selectClaudeSignInEnd({
          inKeychain: false,
          environmentToken: undefined,
          readAuthStatus: neverRead,
          readCredentials,
        }),
      ).toEqual({ endsAtMs: HOUR, renews: false });
      expect(
        yield* selectClaudeSignInEnd({
          inKeychain: true,
          environmentToken: "placeholder",
          readAuthStatus: neverRead,
          readCredentials: neverRead,
        }),
      ).toBeUndefined();
    }),
  );

  it("warns 7 days before a renewing sign-in ends and 1 day before a fixed expiry", () => {
    const reason = (endsAtMs: number, renews: boolean) =>
      describeSignInEnd({ endsAtMs, renews }, 0).reason;
    expect([reason(8 * DAY, true), reason(7 * DAY, true)]).toEqual(["scheduled", "ending"]);
    expect([reason(2 * DAY, false), reason(DAY, false)]).toEqual(["scheduled", "cannotRenew"]);
    expect(reason(0, true)).toBe("expired");
    expect(describeSignInEnd(undefined, 0)).toEqual({ reason: "unknown" });
  });

  it("uses the managed ChatGPT expiry when the saved connection cannot renew", () => {
    const fixed = codexSignInEnd({ expiresAt: DAY, refreshToken: null });
    expect(describeSignInEnd(fixed, 0).reason).toBe("cannotRenew");
    expect(describeSignInEnd(fixed, DAY).reason).toBe("expired");
    const renewing = codexSignInEnd({ expiresAt: DAY, refreshToken: "made-up" });
    expect(describeSignInEnd(renewing, 0).reason).toBe("renews");
  });

  it.effect("checks again when a warning starts, changes or clears, and only then", () =>
    Effect.gen(function* () {
      let end: SignInEnd | undefined = { endsAtMs: DAY + 12 * HOUR, renews: false };
      const signInEnd = makeSignInEndWatch({ rereads: true, read: Effect.sync(() => end) });
      let shown = yield* signInEnd.stamp(provider);
      let checks = 0;
      yield* signInEnd
        .watch(
          signInEnd.stamp(provider).pipe(
            Effect.map((next) => {
              shown = next;
              checks += 1;
            }),
          ),
        )
        .pipe(Effect.forkScoped);

      yield* TestClock.adjust("11 hours");
      expect([checks, shown.auth.signInEnd?.reason]).toEqual([0, "scheduled"]);
      yield* TestClock.adjust("2 hours");
      expect(checks).toBe(1);
      expect(shown.auth.signInEnd).toEqual({
        reason: "cannotRenew",
        endsAt: "1970-01-02T12:00:00.000Z",
      });
      yield* TestClock.adjust("24 hours");
      expect(checks).toBe(2);
      expect(shown.auth.signInEnd?.reason).toBe("expired");
      // Signing in on this computer replaces the copy.
      end = { endsAtMs: 60 * DAY, renews: true };
      yield* TestClock.adjust("1 hour");
      expect([checks, shown.message, shown.auth.signInEnd?.reason]).toEqual([
        3,
        undefined,
        "scheduled",
      ]);
      end = undefined;
      yield* TestClock.adjust("5 minutes");
      expect([checks, shown.auth.signInEnd?.reason]).toEqual([4, "unknown"]);
    }),
  );

  it.effect("honors usage access changes without repeatedly probing Claude auth status", () =>
    Effect.gen(function* () {
      let allowed = false;
      let reads = 0;
      const endsAtMs = (yield* Clock.currentTimeMillis) + HOUR;
      const signInEnd = makeSignInEndWatch({
        rereads: false,
        access: Effect.sync(() => allowed),
        read: Effect.sync(() => {
          reads += 1;
          return { endsAtMs, renews: true };
        }),
      });
      let shown = yield* signInEnd.stamp(provider);
      yield* signInEnd
        .watch(
          Effect.tap(signInEnd.stamp(provider), (next) =>
            Effect.sync(() => {
              shown = next;
            }),
          ),
        )
        .pipe(Effect.forkScoped);
      expect([reads, shown.auth.signInEnd?.reason]).toEqual([0, "needsUsageAccess"]);

      allowed = true;
      yield* TestClock.adjust("15 minutes");
      expect([reads, shown.auth.signInEnd?.reason]).toEqual([1, "ending"]);

      allowed = false;
      yield* TestClock.adjust("5 minutes");
      expect([reads, shown.auth.signInEnd?.reason]).toEqual([1, "needsUsageAccess"]);
    }),
  );

  it.effect("leaves instances that do not use the saved sign-in alone", () =>
    Effect.gen(function* () {
      const signInEnd = makeSignInEndWatch({
        rereads: true,
        read: Effect.succeed({ endsAtMs: HOUR, renews: false }),
      });
      const apiKey = { ...provider, auth: { status: "authenticated" as const, type: "apiKey" } };
      expect(yield* signInEnd.stamp(apiKey)).toBe(apiKey);
      const bedrock = { ...apiKey, auth: { ...apiKey.auth, type: "amazonBedrock" } };
      expect(yield* signInEnd.stamp(bedrock)).toBe(bedrock);
      const signedOut = {
        ...provider,
        status: "error" as const,
        auth: { status: "unauthenticated" as const },
      };
      expect(yield* signInEnd.stamp(signedOut)).toBe(signedOut);
    }),
  );
});
