// The settings of one hosted copy (apps/ai/settings.json) and the check they must pass. The scripts
// run it before a deploy and the Worker runs it again. What it imports has no imports of its own, so it
// works in both.
import { OLD_TOKEN_SECRET } from "../../packages/contracts/src/legacyNames.ts";
import { TOKEN_SECRET } from "../../packages/contracts/src/names.ts";

type TokenName = `${typeof TOKEN_SECRET | typeof OLD_TOKEN_SECRET}${string}`;

export interface Computer {
  /** In the address (/env/<id>/) and, in capitals, in the names of its binding and token. */
  id: string;
  /** What people see. */
  label: string;
  vpcServiceId: string;
  tokenSecret?: TokenName;
}

export interface Monitoring {
  format: "ntfy" | "slack" | "discord";
  webhookSecret: `MONITOR_WEBHOOK${string}`;
}

export interface Settings {
  origin: string;
  workerName: string;
  /** The only accounts that may sign in, in lower case. Exact match after lowercasing. */
  allowedEmails: string[];
  firebase: { projectId: string; apiKey: string; authDomain: string; appId?: string };
  computers: Computer[];
  /** What the Mac, iPhone and Watch apps are called to Apple. Only their builds need it. */
  appBundleId?: string;
  voiceSecret?: `GROQ_API_KEY${string}`;
  monitoring?: Monitoring;
}

export type Checked = { settings: Settings } | { problems: string[] };

type Rule = [test: (text: string) => boolean, must: string];
type Fields = Record<string, Rule>;

const matches = (pattern: RegExp) => (text: string) => pattern.test(text);
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const isHost: Rule = [matches(HOST), "must be a host name such as ai.your-domain.com"];
const isWord: Rule = [matches(/^[\x21-\x7e]+$/), "must be text without spaces"];

const SITE: Fields = {
  origin: [
    (text) => text.startsWith("https://") && HOST.test(text.slice("https://".length)),
    "must be https:// and a host name in lower case, with nothing after it",
  ],
  workerName: [
    matches(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/),
    "must be lower case letters, digits and dashes",
  ],
};
const FIREBASE: Fields = {
  projectId: [
    matches(/^[a-z0-9-]+$/),
    "must be the project id: lower case letters, digits and dashes",
  ],
  apiKey: isWord,
  authDomain: isHost,
};
const COMPUTER: Fields = {
  id: [
    matches(/^[a-z][a-z0-9-]{0,31}$/),
    "must start with a lower case letter and hold only those, digits and dashes (32 at most)",
  ],
  label: [matches(/^(?=\S)[^\p{C}]{1,40}(?<=\S)$/u), "must be 1 to 40 characters"],
  vpcServiceId: [matches(/^[A-Za-z0-9-]+$/), "must be the id of a Workers VPC service"],
};
const APP_ID: Rule = [
  matches(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/),
  "must look like com.your-name.meshrouter",
];
const EMAIL: Rule = [
  // ASCII only: some non-ASCII letters lowercase into ASCII ones.
  (text) =>
    /^[\x21-\x7e]+$/.test(text) && /^[^@]+@[^@]+\.[^@.]+$/.test(text) && !/[A-Z]/.test(text),
  "must be an email address in lower case",
];

const isExample = (text: string) =>
  text.includes("YOUR_") || /(^|[@./])example\.com$/.test(text) || text.startsWith("com.example.");

/** Every problem is named by its place. The value itself is never repeated: this goes to logs. */
export function checkSettings(value: unknown): Checked {
  const problems: string[] = [];

  function text(found: unknown, where: string, [test, must]: Rule) {
    if (found === undefined || found === "") problems.push(`${where} is missing`);
    else if (typeof found !== "string") problems.push(`${where} must be text`);
    else if (/https?:\/\/(?:ntfy\.sh|hooks\.slack\.com|discord\.com\/api\/webhooks)\b/i.test(found))
      problems.push(`${where} must not contain a webhook address`);
    else if (isExample(found)) problems.push(`${where} is still the example value`);
    else if (!test(found)) problems.push(`${where} ${must}`);
  }

  function object(found: unknown, where: string, required: Fields, others: string[] = []) {
    const at = (name: string) => (where ? `${where}.${name}` : name);
    if (typeof found !== "object" || found === null || Array.isArray(found)) {
      problems.push(`${where || "the file"} ${found === undefined ? "is missing" : "must be { }"}`);
      return null;
    }
    const fields = found as Record<string, unknown>;
    for (const [name, rule] of Object.entries(required)) text(fields[name], at(name), rule);
    // A mistyped name would otherwise be ignored without a word.
    for (const name of Object.keys(fields)) {
      if (!Object.hasOwn(required, name) && !others.includes(name))
        problems.push(
          /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
            ? `${at(name)} is not a setting`
            : `${where || "the file"} contains an unknown setting`,
        );
    }
    return fields;
  }

  function list(found: unknown, where: string): unknown[] {
    if (Array.isArray(found) && found.length > 0) return found;
    problems.push(
      `${where} ${found === undefined ? "is missing" : "must be a list of at least one"}`,
    );
    return [];
  }

  const site = object(value, "", SITE, [
    "allowedEmails",
    "firebase",
    "computers",
    "appBundleId",
    "voiceSecret",
    "monitoring",
  ]);
  if (site) {
    list(site.allowedEmails, "allowedEmails").forEach((email, index) => {
      text(email, `allowedEmails[${index}]`, EMAIL);
    });
    const firebase = object(site.firebase, "firebase", FIREBASE, ["appId"]);
    if (firebase?.appId !== undefined) text(firebase.appId, "firebase.appId", isWord);
    const seen = new Set<unknown>();
    const services = new Set<unknown>();
    const tokens = new Set<string>();
    list(site.computers, "computers").forEach((computer, index) => {
      const entry = object(computer, `computers[${index}]`, COMPUTER, ["tokenSecret"]);
      const id = entry?.id;
      if (entry?.tokenSecret !== undefined)
        text(entry.tokenSecret, `computers[${index}].tokenSecret`, [
          matches(new RegExp(`^(?:${TOKEN_SECRET}|${OLD_TOKEN_SECRET})[A-Z0-9_]+$`)),
          `must start with ${TOKEN_SECRET}`,
        ]);
      if (id !== undefined && seen.has(id)) problems.push(`computers[${index}].id is used twice`);
      seen.add(id);
      const service =
        typeof entry?.vpcServiceId === "string"
          ? entry.vpcServiceId.toLowerCase()
          : entry?.vpcServiceId;
      if (service !== undefined && services.has(service))
        problems.push(`computers[${index}].vpcServiceId is used twice`);
      services.add(service);
      if (typeof id === "string") {
        const names: readonly string[] =
          typeof entry?.tokenSecret === "string" ? [entry.tokenSecret] : defaultTokenNames(id);
        if (names.some((name) => tokens.has(name)))
          problems.push(`computers[${index}].tokenSecret is used twice`);
        names.forEach((name) => tokens.add(name));
      }
    });
    if (site.voiceSecret !== undefined)
      text(site.voiceSecret, "voiceSecret", [
        matches(/^GROQ_API_KEY(?:_[A-Z0-9_]+)?$/),
        "must start with GROQ_API_KEY",
      ]);
    if (site.monitoring !== undefined)
      object(site.monitoring, "monitoring", {
        format: [matches(/^(ntfy|slack|discord)$/), "must be ntfy, slack or discord"],
        webhookSecret: [
          matches(/^MONITOR_WEBHOOK(?:_[A-Z0-9_]+)?$/),
          "must start with MONITOR_WEBHOOK",
        ],
      });
    if (site.appBundleId !== undefined) text(site.appBundleId, "appBundleId", APP_ID);
  }
  return problems.length > 0 ? { problems } : { settings: value as Settings };
}

/** How a computer's id is written in COMPUTER_<name> and MESH_TOKEN_<name>. */
export const bindingName = (id: string) => id.toUpperCase().replaceAll("-", "_");

const defaultTokenNames = (id: string): readonly TokenName[] => [
  `${TOKEN_SECRET}${bindingName(id)}`,
  `${OLD_TOKEN_SECRET}${bindingName(id)}`,
];
/** The secrets that can hold a computer's token, best first: an older gate has it under the old name. */
export const tokenNames = (computer: Computer): readonly TokenName[] =>
  computer.tokenSecret ? [computer.tokenSecret] : defaultTokenNames(computer.id);
export const voiceName = (settings: Settings): `GROQ_API_KEY${string}` =>
  settings.voiceSecret ?? "GROQ_API_KEY";
