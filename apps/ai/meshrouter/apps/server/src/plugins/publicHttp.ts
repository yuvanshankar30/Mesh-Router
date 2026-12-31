/**
 * HTTP for addresses that strangers write into a plugin or registry entry: only ones that are
 * public on the internet, so nobody can make this computer ask itself or its network.
 */
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Layer from "effect/Layer";

import * as McpWebhookTransport from "../mcp/McpWebhookTransport.ts";

// Connects only to an address it has checked, so a name can't lead somewhere else a moment later.
const transport = McpWebhookTransport.make([]);

export const layerPublicHttp = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.mapRequestEffect((request) => {
      const refused = (description: string) =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description }),
        });
      return URL.canParse(request.url)
        ? transport.check(new URL(request.url)).pipe(
            Effect.as(request),
            Effect.mapError(({ message }) => refused(message)),
          )
        : Effect.fail(refused("This is not a complete address."));
    }),
  ),
).pipe(Layer.provide(transport.layerClient));
