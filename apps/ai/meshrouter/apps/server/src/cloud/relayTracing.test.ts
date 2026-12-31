import { assert, it } from "@effect/vitest";
import type { ManagedPolicyDocument } from "@meshrouter/contracts/managedPolicy";
import * as RelayTracing from "@meshrouter/shared/relayTracing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { allowedFor, relayLayer } from "./relayTracing.ts";

const tracesTo = (policy?: ManagedPolicyDocument) =>
  Effect.service(RelayTracing.RelayClientTracer).pipe(
    Effect.provide(
      relayLayer(
        { serviceName: "meshrouter-server", runtime: "node", client: "environment-server" },
        (set) => Effect.sync(() => set("minimal")),
        { tracesUrl: "https://traces.example.com", tracesDataset: "relay", tracesToken: "token" },
      ).pipe(Layer.provide(ManagedPolicy.layerTest(policy)), Layer.provide(FetchHttpClient.layer)),
    ),
    Effect.map(Option.isSome),
  );

it.effect("a policy with telemetry off stops relay tracing to MeshRouter Connect", () =>
  Effect.gen(function* () {
    assert.isTrue(yield* tracesTo());
    assert.isFalse(
      yield* tracesTo({
        schemaVersion: 1,
        organization: "Example Corp",
        limits: { telemetry: false },
      }),
    );
  }),
);

it("reports the server's relay tracing policy to clients", () => {
  const host = { MESHROUTER_TELEMETRY_HOST: "http://localhost" };
  assert.isFalse(allowedFor({}, undefined, "full"));
  assert.isTrue(allowedFor(host, undefined, "minimal"));
  assert.isFalse(allowedFor({ ...host, MESHROUTER_TELEMETRY_ENABLED: "false" }, undefined, "full"));
  assert.isFalse(allowedFor({ ...host, CI: "true" }, undefined, "full"));
  assert.isTrue(
    allowedFor({ ...host, CI: "true", MESHROUTER_TELEMETRY_ENABLED: "true" }, undefined),
  );
  assert.isFalse(allowedFor(host, undefined, "off"));
  assert.isFalse(
    allowedFor({ ...host, MESHROUTER_DESKTOP_SHELL_DISCOVERY_PENDING: "1" }, undefined, "full"),
  );
  assert.isFalse(
    allowedFor(
      { ...host, MESHROUTER_TELEMETRY_ENABLED: "true" },
      { organization: "Example Corp", lockedSettings: [], limits: { telemetry: false } },
    ),
  );
});
