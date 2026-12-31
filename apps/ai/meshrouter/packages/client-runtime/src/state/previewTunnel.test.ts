import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { gateBaseUrls } from "../connection/gateComputers.ts";
import {
  BearerConnectionTarget,
  GATE_CONNECTION_ID_PREFIX,
  type PreparedConnection,
} from "../connection/model.ts";
import { createPreviewTunnelUrlReader } from "./previewTunnel.ts";

const environmentId = EnvironmentId.make("env-pc");
const { httpBaseUrl, wsBaseUrl } = gateBaseUrls("https://gate.example.test", "pc");

const read = (connectionId: string) =>
  createPreviewTunnelUrlReader({
    runtime: Atom.runtime(FetchHttpClient.layer),
    registry: AtomRegistry.make(),
    preparedConnectionAtom: () =>
      Atom.make(
        Option.some({
          environmentId,
          label: "Workshop",
          httpBaseUrl,
          socketUrl: `${wsBaseUrl}ws`,
          httpAuthorization: null,
          target: new BearerConnectionTarget({ environmentId, label: "Workshop", connectionId }),
        } as PreparedConnection),
      ),
  })(environmentId);

it("tunnels through the gate, and through no other connection that relies on a cookie", async () => {
  expect(await read(`${GATE_CONNECTION_ID_PREFIX}pc`)).toBe(
    "wss://gate.example.test/env/pc/api/preview/tunnel",
  );
  expect(await read("bearer:other")).toBeNull();
});
