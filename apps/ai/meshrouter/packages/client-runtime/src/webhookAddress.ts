import { resolveEnvironmentUrl } from "./environment/endpoint.ts";
import type { ScheduledTaskWebhookEndpoint } from "@meshrouter/contracts/scheduledTask";
import { isLocalLoopbackHost } from "@meshrouter/shared/hostClassification";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export interface WebhookAddress {
  readonly address: string;
  readonly copyable: boolean;
  readonly note: string | null;
}

/** A computer reached through the website's sign-in, under `/env/<id>/`. The website refuses hooks. */
const isWebsiteComputer = (httpBaseUrl: string) =>
  /^\/env\/[^/]+\/?$/.test(new URL(httpBaseUrl).pathname);

export function webhookAddress(
  endpoint: ScheduledTaskWebhookEndpoint,
  httpBaseUrl: string | null,
  resolve: M = mSource,
): WebhookAddress {
  if (endpoint.url !== null) {
    return { address: endpoint.url, copyable: true, note: null };
  }
  if (httpBaseUrl === null) {
    return {
      address: endpoint.path,
      copyable: false,
      note: resolve(msg("This computer has no address others can call.")),
    };
  }
  if (isWebsiteComputer(httpBaseUrl)) {
    return {
      address: endpoint.path,
      copyable: false,
      note: resolve(
        msg("The website does not pass webhooks on. Call this computer's own address."),
      ),
    };
  }
  const url = resolveEnvironmentUrl(httpBaseUrl, endpoint.path);
  return {
    address: url.href,
    copyable: true,
    note: isLocalLoopbackHost(url.hostname)
      ? resolve(msg("Only this computer can call this address."))
      : resolve(msg("Works wherever this computer's address can be reached.")),
  };
}
