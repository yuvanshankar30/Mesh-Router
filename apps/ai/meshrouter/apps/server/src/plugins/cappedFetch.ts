import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Stream from "effect/Stream";

/**
 * One GET without following redirects, and at most `limit` bytes of its body: `bytes` is undefined
 * past it. What a person looks at stays out of traces.
 */
export const cappedFetch = Effect.fnUntraced(function* (input: {
  readonly url: string;
  readonly accept: string;
  readonly limit: number;
  readonly timeout: Duration.Input;
}) {
  const http = yield* HttpClient.HttpClient;
  return yield* Effect.gen(function* () {
    const response = yield* http
      .execute(HttpClientRequest.get(input.url, { headers: { accept: input.accept } }))
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      );
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    yield* response.stream.pipe(
      Stream.takeWhile((chunk) => {
        size += chunk.byteLength;
        if (size <= input.limit) chunks.push(chunk);
        return size <= input.limit;
      }),
      Stream.runDrain,
      // A redirect may come without a body.
      Effect.catchIf(
        ({ reason }) => reason._tag === "EmptyBodyError",
        () => Effect.void,
      ),
    );
    return {
      status: response.status,
      headers: response.headers,
      bytes: size > input.limit ? undefined : Buffer.concat(chunks),
    };
  }).pipe(Effect.timeout(input.timeout));
});
