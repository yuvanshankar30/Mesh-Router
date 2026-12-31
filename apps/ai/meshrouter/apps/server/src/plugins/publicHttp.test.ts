import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as NodeNet from "node:net";

import { layerPublicHttp } from "./publicHttp.ts";

it.live("asks nothing of this computer or its network", () =>
  Effect.gen(function* () {
    let asked = 0;
    const server = yield* Effect.acquireRelease(
      Effect.callback<NodeNet.Server>((resume) => {
        const listening = NodeNet.createServer((socket) => {
          asked += 1;
          socket.destroy();
        });
        listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
      }),
      (listening) => Effect.sync(() => listening.close()),
    );
    const { port } = server.address() as NodeNet.AddressInfo;
    const http = yield* HttpClient.HttpClient;
    for (const host of ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "2130706433"]) {
      const error = yield* http.get(`http://${host}:${port}/favicon.ico`).pipe(Effect.flip);
      assert.match(error.message, /not a public address/, host);
    }
    for (const host of ["192.168.1.1", "10.0.0.1", "169.254.169.254", "[fe80::1]", "[fd00::1]"]) {
      const error = yield* http.get(`http://${host}/favicon.ico`).pipe(Effect.flip);
      assert.match(error.message, /not a public address/, host);
    }
    assert.strictEqual(asked, 0);
  }).pipe(Effect.scoped, Effect.provide(layerPublicHttp)),
);
