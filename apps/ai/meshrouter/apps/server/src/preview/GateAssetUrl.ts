import { gateMountPath } from "@meshrouter/shared/remote";

import { ASSET_ROUTE_PREFIX } from "../assets/AssetAccess.ts";
import { resolveLocalOrigin } from "../startupAccess.ts";

/**
 * Loads "<gate>/env/<id>/api/assets/..." from this server: the browser here has no gate cookie.
 * Dropping the origin is safe because the asset route only serves tokens signed here.
 * Takes `normalizePreviewUrl` output, so dot segments are already resolved.
 */
export function resolveGateAssetUrl(
  rawUrl: string,
  server: { readonly host: string | undefined; readonly port: number },
): string {
  const url = new URL(rawUrl);
  const mount = gateMountPath(url);
  const path = url.pathname.slice(mount.length);
  if (
    mount === "" ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !path.startsWith(`${ASSET_ROUTE_PREFIX}/`) ||
    /%(?:2f|5c)/i.test(path)
  ) {
    return rawUrl;
  }
  return `${resolveLocalOrigin(server.host, server.port)}${path}${url.search}${url.hash}`;
}
