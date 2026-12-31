import type { ProviderInstanceEnvironment } from "@meshrouter/contracts/providerInstance";

/** Under the server's state folder: one private folder for each added account. */
export const PROVIDER_ACCOUNTS_DIRECTORY = "provider-accounts";

const ACCOUNT_FOLDER_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the server made this folder for one account: `provider-accounts/<driver>/<uuid>`. */
export function isProviderAccountFolder(path: string): boolean {
  const parts = path.split(/[\\/]+/).filter((part) => part.length > 0);
  return (
    parts.at(-3) === PROVIDER_ACCOUNTS_DIRECTORY && ACCOUNT_FOLDER_NAME.test(parts.at(-1) ?? "")
  );
}

// An inherited credential would sign an account of its own in as whoever the server runs as.
const INHERITED_CREDENTIALS = {
  claudeAgent: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"],
  opencode: ["OPENCODE_DB", "OPENCODE_AUTH_CONTENT", "OPENCODE_API_KEY"],
} as const;

/**
 * The names an account with a folder of its own must not inherit from the server's environment.
 * Values set on the instance itself stay.
 */
export function inheritedProviderCredentialNames(
  driver: keyof typeof INHERITED_CREDENTIALS,
  accountFolder: string,
  instanceEnvironment: ProviderInstanceEnvironment | undefined,
): ReadonlyArray<string> {
  if (!isProviderAccountFolder(accountFolder)) return [];
  const own = new Set((instanceEnvironment ?? []).map((variable) => variable.name.toUpperCase()));
  return INHERITED_CREDENTIALS[driver].filter((name) => !own.has(name));
}

/** OpenCode keeps its sign-in under `XDG_DATA_HOME`, which is `<account folder>/data`. */
export function openCodeAccountFolder(
  instanceEnvironment: ProviderInstanceEnvironment | undefined,
): string {
  const dataHome = instanceEnvironment?.find(
    (variable) => variable.name === "XDG_DATA_HOME",
  )?.value;
  return typeof dataHome === "string" ? dataHome.replace(/[\\/]data[\\/]?$/, "") : "";
}

export function withoutVariables(
  environment: NodeJS.ProcessEnv,
  names: ReadonlyArray<string>,
): NodeJS.ProcessEnv {
  if (names.length === 0) return environment;
  const drop = new Set(names);
  return Object.fromEntries(
    Object.entries(environment).filter(([name]) => !drop.has(name.toUpperCase())),
  );
}
