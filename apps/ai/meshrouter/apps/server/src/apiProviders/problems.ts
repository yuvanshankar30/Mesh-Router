import type { ApiHarness, ApiProviderEndpointProblem } from "@meshrouter/shared/apiProviders";

export const apiHarnessOf = (driver: string): ApiHarness | undefined =>
  driver === "claudeAgent" || driver === "codex" || driver === "pi" ? driver : undefined;

/** Our own sentence for an account whose addresses cannot be worked out. */
export const endpointProblemDetail = (
  problem: ApiProviderEndpointProblem,
  name: string,
  harness: ApiHarness,
): string => {
  switch (problem) {
    case "unknownProvider":
      return "This version of MeshRouter does not know that API provider.";
    case "harnessUnavailable":
      return `${harness === "codex" ? "Codex" : harness === "pi" ? "Pi" : "Claude Code"} can't use ${name}.`;
    case "addressMissing":
      return `Enter the address for ${name}.`;
    case "addressInvalid":
      return "That address can't be used. Enter an http or https address without a username, password or query.";
    case "addressNotPrivateHttp":
      return "Use https for an address outside your own network.";
  }
};
