import {
  type Computer as HostedComputer,
  checkSettings as checkShared,
  type Settings as SharedSettings,
} from "../../meshrouter/scripts/lib/hosting-settings-schema.ts";

export {
  bindingName,
  type Monitoring,
  tokenName,
} from "../../meshrouter/scripts/lib/hosting-settings-schema.ts";

export interface Person {
  id: string;
  /** In lower case. One person may have more than one. */
  emails: string[];
}

export interface Computer extends HostedComputer {
  /** The id of the one person who may reach it. Only a file with `people` names owners. */
  owner?: string;
}

export interface Settings extends Omit<SharedSettings, "allowedEmails" | "computers"> {
  people?: Person[];
  /** An older file: one person with all these emails, who owns every computer. */
  allowedEmails?: string[];
  computers: Computer[];
}

export type Checked = { settings: Settings } | { problems: string[] };

const PERSON_ID = /^[a-z][a-z0-9-]{0,31}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The shared check, plus people and owners. A problem names its place and never repeats a value. */
export function checkSettings(value: unknown): Checked {
  if (!isObject(value) || !Object.hasOwn(value, "people")) return checkOnePerson(value);

  const { people, ...rest } = value;
  const problems: string[] = [];
  if (Object.hasOwn(rest, "allowedEmails"))
    problems.push("allowedEmails and people cannot both be there: keep people");
  if (items(people).length === 0) problems.push("people must be a list of at least one");

  const ids = new Set<string>();
  const emails: { email: unknown; where: string }[] = [];
  items(people).forEach((person, index) => {
    const at = `people[${index}]`;
    if (!isObject(person)) {
      problems.push(`${at} must be { }`);
      return;
    }
    if (Object.keys(person).some((name) => name !== "id" && name !== "emails"))
      problems.push(`${at} contains an unknown setting`);
    const { id } = person;
    if (id === undefined || id === "") problems.push(`${at}.id is missing`);
    else if (typeof id !== "string" || !PERSON_ID.test(id))
      problems.push(
        `${at}.id must start with a lower case letter and hold only those, digits and dashes (32 at most)`,
      );
    else if (ids.has(id)) problems.push(`${at}.id is used twice`);
    else ids.add(id);
    if (items(person.emails).length === 0)
      problems.push(`${at}.emails must be a list of at least one`);
    items(person.emails).forEach((email, position) => {
      const where = `${at}.emails[${position}]`;
      if (emails.some((other) => other.email === email)) problems.push(`${where} is used twice`);
      emails.push({ email, where });
    });
  });

  const computers = items(rest.computers).map((computer, index) => {
    if (!isObject(computer)) return computer;
    const { owner, ...others } = computer;
    if (owner === undefined || owner === "") problems.push(`computers[${index}].owner is missing`);
    else if (typeof owner !== "string" || !ids.has(owner))
      problems.push(`computers[${index}].owner is not the id of anyone in people`);
    return others;
  });

  // The shared check knows only the older form. It gets that, and its answer gets the new places.
  const shared = checkShared({
    ...rest,
    ...(Array.isArray(rest.computers) ? { computers } : {}),
    allowedEmails: emails.map(({ email }) => email),
  });
  for (const problem of "problems" in shared ? shared.problems : []) {
    const place = /^allowedEmails\[(\d+)\]/.exec(problem);
    if (place) problems.push(emails[Number(place[1])]?.where + problem.slice(place[0].length));
    // Anything else it says of that list is that it is empty, which is said above.
    else if (!problem.startsWith("allowedEmails ")) problems.push(problem);
  }
  return problems.length > 0 ? { problems } : { settings: value as unknown as Settings };
}

function checkOnePerson(value: unknown): Checked {
  const shared = checkShared(value);
  if (!("problems" in shared)) return shared;
  return {
    problems: shared.problems.map((problem) =>
      problem
        .replace(/^allowedEmails is missing$/, "people or allowedEmails is missing")
        .replace(/^(computers\[\d+\]\.owner) is not a setting$/, "$1 needs people"),
    ),
  };
}

export const voiceName = (settings: Settings) => settings.voiceSecret ?? "GROQ_API_KEY";

/** Everyone who may sign in. An older file has one person. */
export const peopleOf = (settings: Settings): Person[] =>
  settings.people ?? [{ id: "owner", emails: settings.allowedEmails ?? [] }];

/** Whose email this is. Null for nobody's, and when it is not clear whose. */
export function personOf(settings: Settings, email: string): string | null {
  const found = peopleOf(settings).filter((person) => person.emails.includes(email));
  return found.length === 1 && found[0] ? found[0].id : null;
}

/**
 * The computers of the person with this email, or none. The only code that reads the full list for
 * a request: with it, another person's computer is the same as one that does not exist.
 */
export function computersOf(settings: Settings, email: string): Computer[] {
  const person = personOf(settings, email);
  if (person === null) return [];
  if (!settings.people) return settings.computers;
  return settings.computers.filter((computer) => computer.owner === person);
}
