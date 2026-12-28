import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { checkIsolation, wranglerConfig } from "../scripts/settings.mjs";
import { checkSettings } from "../src/settings.ts";
import { SETTINGS } from "./harness.ts";

const problems = (value: unknown) => {
  const checked = checkSettings(value);
  return "problems" in checked ? checked.problems : [];
};
const firebase = SETTINGS.firebase;
const computer = SETTINGS.computers[0];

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

  it("never repeats a value", () => {
    const secret = "oops a secret";
    const all = { origin: secret, allowedEmails: [secret], firebase: { apiKey: secret } };
    expect(problems(all).join("\n")).not.toContain(secret);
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
        tokenSecret: "T3_TOKEN_TEST_PC" as const,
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
      { ...test, computers: [{ ...test.computers[0]!, tokenSecret: "T3_TOKEN_PC" as const }] },
      "secret name",
    ],
    [{ ...test, voiceSecret: "GROQ_API_KEY" as const }, "secret name"],
  ])("rejects a shared resource", (settings, problem) => {
    expect(() => checkIsolation(SETTINGS, settings)).toThrow(problem);
  });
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
        tokenSecret: "T3_TOKEN_TEST_PC" as const,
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
