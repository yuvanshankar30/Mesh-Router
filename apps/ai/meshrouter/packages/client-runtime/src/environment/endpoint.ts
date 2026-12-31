import { gateMountPath } from "@meshrouter/shared/remote";

export * from "@meshrouter/shared/advertisedEndpoint";

/** Resolves an environment's root-relative URL, keeping it under a gate mount. */
export const resolveEnvironmentUrl = (baseUrl: string, relativeUrl: string): URL => {
  const rootRelative = relativeUrl.startsWith("/") && !relativeUrl.startsWith("//");
  return new URL(
    rootRelative ? `${gateMountPath(new URL(baseUrl))}${relativeUrl}` : relativeUrl,
    baseUrl,
  );
};

export const environmentEndpointUrl = (httpBaseUrl: string, pathname: string): string => {
  const url = new URL(httpBaseUrl);
  url.pathname = `${gateMountPath(url)}${pathname}`;
  url.search = "";
  url.hash = "";
  return url.toString();
};
