import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { OLD_TOKEN_SECRET } from "../../meshrouter/packages/contracts/src/legacyNames.ts";
import { checkIsolation, wranglerConfig } from "../scripts/settings.mjs";
import { checkSettings, computersOf, type Settings } from "../src/settings.ts";
import { SETTINGS } from "./harness.ts";

const problems = (value: unknown) => {
  const checked = checkSettings(value);
  return "problems" in checked ? checked.problems : [];
};
const firebase = SETTINGS.firebase;
const computer = SETTINGS.computers[0];
const a = { id: "person-a", emails: ["a@kite.example"] };
const b = { id: "person-b", emails: ["b@kite.example"] };
const aMac = { id: "a-mac", label: "Mac", owner: a.id, vpcServiceId: "service-a" };
const bMac = { id: "b-mac", label: "Mac", owner: b.id, vpcServiceId: "service-b" };
const { allowedEmails: _, ...rest } = SETTINGS;
const PEOPLE = { ...rest, people: [a, b], computers: [aMac, bMac] };

describe("settings", () => {
  it("accepts complete settings", () => {
    expect(checkSettings(SETTINGS)).toEqual({ settings: SETTINGS });
    expect(problems({ ...SETTINGS, appBundleId: "com.kite.meshrouter" })).toEqual([]);
  });

  it.each([
    [undefined, "the file is missing"],
    [[], "the file must be { }"],
    [{ ...SETTINGS, origin: undefined }, "origin is missing"],
    [{ ...SETTINGS, origin: "http://ai.kite.example" }, "origin must be https://"],
    [{ ...SETTINGS, origin: "https://ai.kite.example/" }, "origin must be https://"],
    [{ ...SETTINGS, origin: "https://AI.kite.example" }, "origin must be https://"],
    [{ ...SETTINGS, origin: "https://me@ai.kite.example" }, "origin must be https://"],
    [{ ...SETTINGS, origin: "https://ai.example.com" }, "origin is still the example value"],
    [{ ...SETTINGS, workerName: "Kite Gate" }, "workerName must be"],
    [{ ...SETTINGS, allowedEmails: undefined }, "allowedEmails is missing"],
    [{ ...SETTINGS, allowedEmails: [] }, "allowedEmails must be a list of at least one"],
    [{ ...SETTINGS, allowedEmails: "a@kite.example" }, "allowedEmails must be a list"],
    [{ ...SETTINGS, allowedEmails: ["*"] }, "allowedEmails[0] must be an email"],
    [{ ...SETTINGS, allowedEmails: ["Me@kite.example"] }, "allowedEmails[0] must be an email"],
    [{ ...SETTINGS, allowedEmails: ["\u212Aite@kite.example"] }, "allowedEmails[0] must be"],
    [{ ...SETTINGS, allowedEmails: ["you@example.com"] }, "allowedEmails[0] is still the example"],
    [{ ...SETTINGS, firebase: undefined }, "firebase is missing"],
    [{ ...SETTINGS, firebase: { ...firebase, projectId: "" } }, "firebase.projectId is missing"],
    [
      { ...SETTINGS, firebase: { ...firebase, authDomain: "kite.example; script-src *" } },
      "firebase.authDomain must be a host name",
    ],
    [
      { ...SETTINGS, firebase: { ...firebase, apiKey: "YOUR_FIREBASE_WEB_API_KEY" } },
      "firebase.apiKey is still the example value",
    ],
    [{ ...SETTINGS, computers: [] }, "computers must be a list of at least one"],
    [{ ...SETTINGS, computers: [{ ...computer, id: "../x" }] }, "computers[0].id must start"],
    [{ ...SETTINGS, computers: [{ ...computer, label: " " }] }, "computers[0].label must be"],
    [{ ...SETTINGS, computers: [computer, computer] }, "computers[1].id is used twice"],
    [{ ...SETTINGS, allowedEmail: ["x"] }, "allowedEmail is not a setting"],
  ])("refuses %j", (value, problem) => {
    expect(problems(value).join("\n")).toContain(problem);
  });

  it("accepts people who each own computers, and one with none yet", () => {
    expect(checkSettings(PEOPLE)).toEqual({ settings: PEOPLE });
    const third = { id: "person-c", emails: ["c@kite.example"] };
    expect(problems({ ...PEOPLE, people: [...PEOPLE.people, third] })).toEqual([]);
  });

  // Test 8 of docs/guides/people-design.md.
  it.each([
    [{ ...PEOPLE, people: undefined }, "people must be a list of at least one"],
    [{ ...PEOPLE, people: [] }, "people must be a list of at least one"],
    [{ ...SETTINGS, allowedEmails: undefined }, "people or allowedEmails is missing"],
    [{ ...PEOPLE, allowedEmails: ["a@kite.example"] }, "allowedEmails and people cannot both"],
    [{ ...PEOPLE, people: ["a"] }, "people[0] must be { }"],
    [{ ...PEOPLE, people: [{ ...a, id: undefined }, b] }, "people[0].id is missing"],
    [{ ...PEOPLE, people: [{ ...a, id: "Person A" }, b] }, "people[0].id must start with"],
    [{ ...PEOPLE, people: [a, { ...b, id: a.id }] }, "people[1].id is used twice"],
    [{ ...PEOPLE, people: [{ ...a, admin: true }, b] }, "people[0] contains an unknown setting"],
    [{ ...PEOPLE, people: [a, { ...b, emails: [] }] }, "people[1].emails must be a list"],
    [{ ...PEOPLE, people: [a, { ...b, emails: a.emails }] }, "people[1].emails[0] is used twice"],
    [{ ...PEOPLE, people: [a, { ...b, emails: ["B@kite.example"] }] }, "people[1].emails[0] must"],
    [
      { ...PEOPLE, people: [a, { ...b, emails: ["b@example.com"] }] },
      "people[1].emails[0] is still",
    ],
    [
      { ...PEOPLE, computers: [aMac, { ...bMac, owner: undefined }] },
      "computers[1].owner is missing",
    ],
    [{ ...PEOPLE, computers: [aMac, { ...bMac, owner: "" }] }, "computers[1].owner is missing"],
    [{ ...PEOPLE, computers: [aMac, { ...bMac, owner: "x" }] }, "computers[1].owner is not the id"],
    [{ ...PEOPLE, computers: [aMac, { ...bMac, owner: [b.id] }] }, "computers[1].owner is not the"],
    [{ ...PEOPLE, computers: [aMac, { ...bMac, id: "a-mac" }] }, "computers[1].id is used twice"],
    [{ ...PEOPLE, computers: "x" }, "computers must be a list of at least one"],
    [{ ...SETTINGS, computers: [aMac] }, "computers[0].owner needs people"],
  ])("refuses people or owners that are not clear: %j", (value, problem) => {
    expect(problems(value).join("\n")).toContain(problem);
  });

  it("gives each email its own person's computers, and an unclear one none", () => {
    const labels = (settings: Settings, email: string) =>
      computersOf(settings, email).map(({ id }) => id);
    expect(labels(PEOPLE, "a@kite.example")).toEqual(["a-mac"]);
    expect(labels(PEOPLE, "b@kite.example")).toEqual(["b-mac"]);
    for (const email of ["c@kite.example", "A@kite.example", "", "person-a"])
      expect(labels(PEOPLE, email)).toEqual([]);
    // The check refuses such a file. Should one ever get past it, it still opens nothing.
    expect(
      labels({ ...PEOPLE, people: [a, { ...b, emails: a.emails }] }, "a@kite.example"),
    ).toEqual([]);
    expect(labels({ ...PEOPLE, computers: SETTINGS.computers }, "a@kite.example")).toEqual([]);
    // An older file is one person who owns every computer.
    for (const email of SETTINGS.allowedEmails ?? [])
      expect(labels(SETTINGS, email)).toEqual(["pc", "mac"]);
    expect(labels(SETTINGS, "a@kite.example")).toEqual([]);
  });

  it("never repeats a value", () => {
    const secret = "oops a secret";
    const all = { origin: secret, allowedEmails: [secret], firebase: { apiKey: secret } };
    expect(problems(all).join("\n")).not.toContain(secret);
    const people = [{ id: secret, emails: [secret], [secret]: 1 }];
    const computers = [{ ...computer, owner: secret }];
    expect(problems({ ...PEOPLE, people, computers }).join("\n")).not.toContain(secret);
  });

  it("refuses the example until every value is filled in", async () => {
    const example = JSON.parse(
      await readFile(new URL("../../settings.example.json", import.meta.url), "utf8"),
    );
    const left = problems(example);
    expect(left.length).toBeGreaterThanOrEqual(9);
    expect(
      left.every((problem) => /is still the example value$|is used twice$/.test(problem)),
    ).toBe(true);
  });
});

describe("wrangler.jsonc", () => {
  it("gets the domain, the settings and one private link per computer", () => {
    const config = wranglerConfig(SETTINGS);
    expect(config.name).toBe(SETTINGS.workerName);
    expect(config.routes).toEqual([
      { pattern: new URL(SETTINGS.origin).hostname, custom_domain: true },
    ]);
    expect(config.vars.GATE_SETTINGS).toEqual(SETTINGS);
    expect(config.vpc_services).toEqual([
      { binding: "COMPUTER_PC", service_id: "service-1" },
      { binding: "COMPUTER_MAC", service_id: "service-2" },
    ]);
  });
});

describe("the settings command", () => {
  const script = fileURLToPath(new URL("../scripts/settings.mjs", import.meta.url));
  const run = async (file: string, ...args: string[]) => {
    const env = { ...process.env, MESHROUTER_SETTINGS: file };
    try {
      const { stdout } = await promisify(execFile)(process.execPath, [script, ...args], { env });
      return { code: 0, said: stdout.trim() };
    } catch (error) {
      const { code, stderr } = error as { code: number; stderr: string };
      return { code, said: stderr };
    }
  };

  it("prints one value, and stops with the reason when the file is not right", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "gate-settings-"));
    const file = path.join(dir, "settings.json");
    expect(await run(file, "get", "origin")).toMatchObject({
      code: 1,
      said: expect.stringContaining("Copy apps/ai/settings.example.json"),
    });
    await writeFile(file, JSON.stringify(SETTINGS));
    expect(await run(file, "get", "origin")).toEqual({ code: 0, said: SETTINGS.origin });
    expect(await run(file, "get", "appBundleId")).toMatchObject({ code: 1 });
    await writeFile(file, JSON.stringify({ ...SETTINGS, allowedEmails: [] }));
    expect(await run(file, "get", "origin")).toMatchObject({
      code: 1,
      said: expect.stringContaining("- allowedEmails must be a list of at least one"),
    });
  });
});

describe("test copy isolation", () => {
  const test = {
    ...SETTINGS,
    origin: "https://test.example.net",
    workerName: "meshrouter-gate-test",
    firebase: {
      projectId: "test-example",
      apiKey: "public-test-key",
      authDomain: "test.example.net",
    },
    computers: [
      {
        id: "pc",
        label: "Test",
        vpcServiceId: "test-service",
        tokenSecret: "MESH_TOKEN_TEST_PC" as const,
      },
    ],
    voiceSecret: "GROQ_API_KEY_TEST" as const,
  };
  it("permits independent resources with the same computer id", () => {
    expect(() => checkIsolation(SETTINGS, test)).not.toThrow();
  });
  it.each([
    [{ ...test, origin: SETTINGS.origin }, "address"],
    [{ ...test, workerName: SETTINGS.workerName }, "Worker name"],
    [
      { ...test, firebase: { ...test.firebase, projectId: SETTINGS.firebase.projectId } },
      "Firebase project",
    ],
    [
      { ...test, firebase: { ...test.firebase, authDomain: SETTINGS.firebase.authDomain } },
      "address",
    ],
    [
      {
        ...test,
        computers: [{ ...test.computers[0]!, vpcServiceId: SETTINGS.computers[0]!.vpcServiceId }],
      },
      "computer link",
    ],
    [
      { ...test, computers: [{ ...test.computers[0]!, tokenSecret: "MESH_TOKEN_PC" as const }] },
      "secret name",
    ],
    [{ ...test, voiceSecret: "GROQ_API_KEY" as const }, "secret name"],
  ])("rejects a shared resource", (settings, problem) => {
    expect(() => checkIsolation(SETTINGS, settings)).toThrow(problem);
  });
});

it("finds a computer's secret taken by another one's, under both its names", () => {
  const [first] = SETTINGS.computers;
  const other = { ...first!, id: "other", vpcServiceId: "service-other" };
  for (const tokenSecret of ["MESH_TOKEN_PC", `${OLD_TOKEN_SECRET}PC`] as const) {
    expect(problems({ ...SETTINGS, computers: [first, { ...other, tokenSecret }] })).toContain(
      "computers[1].tokenSecret is used twice",
    );
  }
});

describe("monitoring settings", () => {
  const monitoring = { format: "ntfy", webhookSecret: "MONITOR_WEBHOOK" } as const;
  it("adds a schedule only for configured monitoring and keeps the address out of the config", () => {
    expect(wranglerConfig(SETTINGS)).toHaveProperty("triggers.crons", []);
    const configured = { ...SETTINGS, monitoring };
    expect(checkSettings(configured)).toEqual({ settings: configured });
    expect(wranglerConfig(configured)).toHaveProperty("triggers.crons", ["*/5 * * * *"]);
    expect(
      problems({
        ...configured,
        monitoring: { ...monitoring, address: "https://example.com/private" },
      }),
    ).toContain("monitoring.address is not a setting");
    const address = "https://example.net/private-example";
    expect(
      problems({ ...configured, monitoring: { ...monitoring, [address]: true } }).join(" "),
    ).not.toContain(address);
    expect(problems({ ...configured, monitoring: { ...monitoring, format: "email" } })).toContain(
      "monitoring.format must be ntfy, slack or discord",
    );
    expect(problems({ ...configured, monitoring: { ...monitoring, webhookSecret: "" } })).toContain(
      "monitoring.webhookSecret is missing",
    );
  });
});

it("rejects a monitoring secret name shared by live and test", () => {
  const monitoring = { format: "discord", webhookSecret: "MONITOR_WEBHOOK" } as const;
  const test = {
    ...SETTINGS,
    origin: "https://test.example.net",
    workerName: "meshrouter-gate-test",
    firebase: { projectId: "test-example", apiKey: "test-key", authDomain: "test.example.net" },
    computers: [
      {
        id: "pc",
        label: "Test",
        vpcServiceId: "test-service",
        tokenSecret: "MESH_TOKEN_TEST_PC" as const,
      },
    ],
    voiceSecret: "GROQ_API_KEY_TEST" as const,
    monitoring,
  };
  expect(() => checkIsolation({ ...SETTINGS, monitoring }, test)).toThrow("secret name");
  expect(() =>
    checkIsolation(
      { ...SETTINGS, monitoring },
      {
        ...test,
        monitoring: { ...monitoring, webhookSecret: "MONITOR_WEBHOOK_TEST" },
      },
    ),
  ).not.toThrow();
});
