// Runs on the PC (send-accounts.py starts it). Reads one JSON message from stdin, writes the
// accounts and shared skills under E:\ai and registers them in MeshRouter's settings. Prints no secret.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const ROOT = "E:\\ai\\accounts";
const SKILLS = "E:\\ai\\skills";
const PLACES = {
  claude: ROOT,
  codex: ROOT,
  opencode: ROOT,
  skills: "E:\\ai",
  antigravity: "E:\\ai\\t3\\userdata\\providers",
};
const SETTINGS = "E:\\ai\\t3\\userdata\\settings.json";
const {
  files,
  instances,
  defaultModel,
  skills = [],
  syncedSkills = [],
} = JSON.parse(readFileSync(0, "utf8"));

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const save = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
};

for (const { to, text, login, merge, base64 } of files) {
  const top = to.split("/", 1)[0];
  const place = PLACES[top] && path.join(PLACES[top], top);
  const file = path.resolve(PLACES[top] ?? ROOT, to);
  if (!place || !file.startsWith(place + path.sep)) throw new Error(`Refused path: ${to}`);
  const old = read(file);
  // A refresh token means someone signed in on this PC. That sign-in renews itself: keep it.
  if (login && (old?.claudeAiOauth?.refreshToken || old?.tokens?.refresh_token)) {
    console.log(`kept this PC's own sign-in: ${to}`);
    continue;
  }
  if (merge === "missing" && existsSync(file)) continue;
  save(
    file,
    base64
      ? Buffer.from(text, "base64")
      : merge === "keys"
        ? JSON.stringify({ ...old, ...JSON.parse(text) }, null, 2)
        : text,
  );
  console.log(`saved ${to}`);
}

const isLink = (file) => Boolean(lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink());
/** Junctions need no administrator rights. A real folder that is already there stays. */
function link(from, target) {
  if (isLink(from)) rmSync(from);
  if (existsSync(from)) return false;
  mkdirSync(path.dirname(from), { recursive: true });
  symlinkSync(target, from, "junction");
  return true;
}
if (skills.length > 0) {
  // Codex and OpenCode read the first, Antigravity the second.
  for (const place of [".agents\\skills", ".gemini\\config\\skills"]) {
    if (!link(path.join(homedir(), place), SKILLS)) console.log(`left as it was: ~\\${place}`);
  }
  // Claude's folder also holds the skills it syncs itself, so each shared one is linked by name.
  for (const account of readdirSync(path.join(ROOT, "claude"))) {
    const folder = path.join(ROOT, "claude", account, "skills");
    for (const name of skills)
      if (!syncedSkills.includes(name)) link(path.join(folder, name), path.join(SKILLS, name));
  }
}

if (instances) {
  const settings = read(SETTINGS);
  if (!settings) throw new Error("MeshRouter's settings could not be read");
  const next = { ...settings, providerInstances: { ...settings.providerInstances } };
  for (const [id, instance] of Object.entries(instances)) {
    const own = read(path.join(instance.config.homePath ?? ROOT, "auth.json"))?.tokens
      ?.refresh_token;
    next.providerInstances[id] = {
      ...next.providerInstances[id],
      ...instance,
      enabled: instance.enabled || Boolean(own),
    };
  }
  // Without this, new threads would start on whichever tool is listed first.
  next.defaultModelSelection ??= defaultModel;
  if (JSON.stringify(next) !== JSON.stringify(settings)) {
    copyFileSync(SETTINGS, `${SETTINGS}.before-accounts`);
    save(SETTINGS, JSON.stringify(next, null, 2));
    console.log(`registered ${Object.keys(instances).length} accounts`);
  }
}
