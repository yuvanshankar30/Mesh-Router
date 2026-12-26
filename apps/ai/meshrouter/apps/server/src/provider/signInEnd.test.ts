import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import {
  makeSignInEndWatch,
  parseClaudeAuthStatusEnd,
  readClaudeSignInEnd,
  readCodexSignInEnd,
  signInEndWarning,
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
      expect(yield* claude({ ...access, refreshToken: "made-up" })).toBeUndefined();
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
      expect(yield* codex("made-up")).toBeUndefined();

      expect(
        yield* parseClaudeAuthStatusEnd(
          '{"loggedIn":true,"loginExpiresAt":"1970-01-02T00:00:00Z"}',
        ),
      ).toEqual({ endsAtMs: DAY, renews: true });
      expect(yield* parseClaudeAuthStatusEnd('{"loginExpiresAt":null}')).toBeUndefined();
    }),
  );

  it("warns 7 days before a renewing sign-in ends and 1 day before a copied one", () => {
    const warns = (endsAtMs: number, renews: boolean) =>
      signInEndWarning({ endsAtMs, renews }, 0) !== undefined;
    expect([warns(8 * DAY, true), warns(6 * DAY, true)]).toEqual([false, true]);
    expect([warns(2 * DAY, false), warns(8 * HOUR, false)]).toEqual([false, true]);
    expect(signInEndWarning({ endsAtMs: 0, renews: true }, HOUR)?.message).toContain("ended at");
    expect(signInEndWarning(undefined, 0)).toBeUndefined();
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
      expect([checks, shown.message]).toEqual([0, undefined]);
      yield* TestClock.adjust("2 hours");
      expect([checks, shown.auth.signInEndsAt]).toEqual([1, "1970-01-02T12:00:00.000Z"]);
      yield* TestClock.adjust("24 hours");
      expect(checks).toBe(2);
      expect(shown.message).toContain("ended at");
      // Signing in on this computer replaces the copy.
      end = { endsAtMs: 60 * DAY, renews: true };
      yield* TestClock.adjust("1 hour");
      expect([checks, shown.message, shown.auth.signInEndsAt]).toEqual([3, undefined, undefined]);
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
      const signedOut = { ...provider, status: "error" as const };
      expect(yield* signInEnd.stamp(signedOut)).toBe(signedOut);
    }),
  );
});
