// Azure Trusted Signing from a non-Windows host, for the CLI archive. jsign reads AZURE_TENANT_ID,
// AZURE_CLIENT_ID and AZURE_CLIENT_SECRET itself when no --storepass is given.

import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// Upstream failures worth another attempt: Azure's `InternalError` (seen in
// release runs on both the certificate chain and the sign call), HTTP 429/5xx,
// and dropped connections. Credential, permission and input errors never match.
const TRANSIENT_JSIGN_ERROR =
  /\bInternalError - |HTTP Error (?:429|5\d\d)\b|java\.net\.(?:SocketTimeoutException|ConnectException)\b|Connection reset\b/;
const JSIGN_RETRIES = 3;
const STDERR_TAIL_CHARS = 64 * 1024;

export class JsignFailedError extends Schema.TaggedError<JsignFailedError>()("JsignFailedError", {
  files: Schema.Array(Schema.String),
  exitCode: Schema.Number,
  transient: Schema.Boolean,
}) {
  override get message() {
    return `jsign exited with code ${String(this.exitCode)} signing ${this.files.join(", ")}${this.transient ? " (transient Azure Trusted Signing error)" : ""}.`;
  }
}

/** Runs jsign, forwarding its stderr as it arrives and returning a tail of it for classification. */
const runJsign = Effect.fn("runJsign")(function* (jsign: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(jsign, args, { stdout: "inherit", stderr: "pipe" }),
  );
  const decoder = new TextDecoder();
  let stderr = "";
  const [exitCode] = yield* Effect.all(
    [
      child.exitCode.pipe(Effect.map(Number)),
      Stream.runForEach(child.stderr, (chunk) =>
        Effect.sync(() => {
          process.stderr.write(chunk);
          stderr = (stderr + decoder.decode(chunk, { stream: true })).slice(-STDERR_TAIL_CHARS);
        }),
      ),
    ],
    { concurrency: "unbounded" },
  );
  return { exitCode, stderr };
});

/** Signs every file with one jsign process, so they share its startup and Azure login. */
export const signWithJsign = Effect.fn("signWithJsign")(function* (files: ReadonlyArray<string>) {
  const { jsign, endpoint, account, profile } = yield* Config.all({
    jsign: Config.String("MESHROUTER_JSIGN").pipe(Config.withDefault("jsign")),
    endpoint: Config.String("AZURE_TRUSTED_SIGNING_ENDPOINT"),
    account: Config.String("AZURE_TRUSTED_SIGNING_ACCOUNT_NAME"),
    profile: Config.String("AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME"),
  });
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const args = [
    "--storetype",
    "TRUSTEDSIGNING",
    "--keystore",
    new URL(endpoint).host,
    "--alias",
    `${account}/${profile}`,
    "--alg",
    "SHA-256",
    "--tsaurl",
    "http://timestamp.acs.microsoft.com",
    "--tsmode",
    "RFC3161",
    // jsign appends a nested signature by default; signtool replaces.
    "--replace",
  ];

  let attempt = 0;
  // jsign rewrites its input in place and stops at the first failure, so each
  // attempt signs fresh copies, and they replace the files (same directory, so
  // each rename is atomic) only once jsign finished with all of them.
  const signCopies = Effect.gen(function* () {
    attempt++;
    const copies = yield* Effect.forEach(files, (file) =>
      Effect.gen(function* () {
        const dir = yield* fs.makeTempDirectoryScoped({
          directory: path.dirname(file),
          prefix: ".jsign-",
        });
        const copy = path.join(dir, path.basename(file));
        yield* fs.copyFile(file, copy);
        return { file, copy };
      }),
    );
    const { exitCode, stderr } = yield* runJsign(jsign, [
      ...args,
      ...copies.map(({ copy }) => copy),
    ]);
    if (exitCode !== 0) {
      const error = new JsignFailedError({
        files,
        exitCode,
        transient: TRANSIENT_JSIGN_ERROR.test(stderr),
      });
      if (error.transient && attempt <= JSIGN_RETRIES) {
        yield* Effect.logWarning(
          `[jsign] ${error.message} Attempt ${String(attempt)} of ${String(JSIGN_RETRIES + 1)}; retrying.`,
        );
      }
      return yield* error;
    }
    yield* Effect.forEach(copies, ({ file, copy }) => fs.rename(copy, file), { discard: true });
  }).pipe(Effect.scoped);

  yield* signCopies.pipe(
    Effect.retry({
      schedule: Schedule.exponential("5 seconds"),
      times: JSIGN_RETRIES,
      while: (error) => error._tag === "JsignFailedError" && error.transient,
    }),
  );
});
