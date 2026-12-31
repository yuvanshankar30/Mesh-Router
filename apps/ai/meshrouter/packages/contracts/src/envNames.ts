// Settings in the environment have two spellings: ours, and the one from before that installed services, people's
// shells and setup scripts still use. Only legacyNames.ts and names.ts may be imported here: programs load this file
// before anything else, so that everything after it can read the new names only.
import { OLD_ENV, OLD_SHORT_ENV } from "./legacyNames.ts";
import { ENV, SHORT_ENV } from "./names.ts";

type Environment = Record<string, string | undefined>;

const SPELLINGS = [
  [ENV, OLD_ENV],
  [SHORT_ENV, OLD_SHORT_ENV],
] as const;

// Never had another name. An API account's key is taken out of every program's environment by its one name, so a copy
// under a second one would reach the programs.
const ONE_NAME = ["API_KEY", "API_ACCOUNT", "BRIDGE_TOKEN"].flatMap((name) => [
  `${ENV}${name}`,
  `${OLD_ENV}${name}`,
]);

/** `MESHROUTER_LAN` for either spelling of it, and any other name as it is. */
export const newEnvName = (name: string): string => {
  if (ONE_NAME.includes(name)) return name;
  for (const [now, before] of SPELLINGS) {
    if (name.startsWith(before)) return `${now}${name.slice(before.length)}`;
  }
  return name;
};

/** The names one setting goes by, the new one first. One name when it is not ours. */
export const envNamesOf = (name: string): ReadonlyArray<string> => {
  if (ONE_NAME.includes(name)) return [name];
  const current = newEnvName(name);
  for (const [now, before] of SPELLINGS) {
    if (current.startsWith(now)) return [current, `${before}${current.slice(now.length)}`];
  }
  return [name];
};

/**
 * Gives every setting that has only its old name the new one too, in place. Not the address releases are downloaded
 * from: an old one can point at the original program, which would then be installed over MeshRouter.
 */
export const fillNewEnv = (environment: Environment): void => {
  for (const [name, value] of Object.entries(environment)) {
    const current = newEnvName(name);
    if (current === name || value === undefined || current.endsWith("RELEASE_BASE_URL")) continue;
    if (!environment[current]) environment[current] = value;
  }
};

/** The same variables under both spellings, for a program that may know only the old one. The new name wins. */
export const withBothEnvNames = <Value>(
  environment: Readonly<Record<string, Value>>,
): Record<string, Value> => {
  const both: Record<string, Value> = {};
  for (const [name, value] of Object.entries(environment)) {
    const names = envNamesOf(name);
    if (name !== names[0] && Object.hasOwn(environment, names[0]!)) continue;
    for (const spelling of names) both[spelling] = value;
  }
  return both;
};

/** Removes a setting under both spellings, so that a child program cannot find the old one and use it. */
export const deleteEnv = (environment: Environment, ...names: ReadonlyArray<string>): void => {
  for (const name of names.flatMap(envNamesOf)) delete environment[name];
};
