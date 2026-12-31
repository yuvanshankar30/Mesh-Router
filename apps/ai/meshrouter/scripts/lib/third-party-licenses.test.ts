// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise the Node filesystem build boundary.

import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  generateThirdPartyLicenseManifest,
  thirdPartyLicensesPlugin,
} from "./third-party-licenses.js";

const tempDirectories: string[] = [];

async function writeJson(path: string, value: unknown): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
  await NodeFSP.writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
}

async function createFixture(): Promise<{
  readonly appManifest: string;
  readonly configFile: string;
  readonly dependencyRoot: string;
  readonly root: string;
}> {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "meshrouter-licenses-"));
  tempDirectories.push(root);
  const appManifest = NodePath.join(root, "package.json");
  const dependencyRoot = NodePath.join(root, "node_modules", "demo-dependency");
  const configFile = NodePath.join(root, "third-party-licenses.config.json");

  await writeJson(appManifest, {
    name: "fixture-app",
    dependencies: { "demo-dependency": "1.2.3" },
  });
  await writeJson(NodePath.join(dependencyRoot, "package.json"), {
    name: "demo-dependency",
    version: "1.2.3",
    license: "MIT",
    main: "index.js",
    repository: "example/demo-dependency",
  });
  await NodeFSP.writeFile(NodePath.join(dependencyRoot, "index.js"), "export {};\n", "utf8");
  await NodeFSP.writeFile(
    NodePath.join(dependencyRoot, "LICENSE"),
    "Demo MIT license text\n",
    "utf8",
  );
  await NodeFSP.writeFile(NodePath.join(root, "asset-notice.txt"), "Asset notice text\n", "utf8");
  await writeJson(configFile, {
    customNotices: [
      {
        name: "demo-asset",
        license: "CC-BY-4.0",
        noticeFile: "asset-notice.txt",
        bundles: ["assets", "web"],
      },
    ],
    packageOverrides: [],
  });
  return { appManifest, configFile, dependencyRoot, root };
}

afterEach(async () => {
  await Promise.all(
    tempDirectories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { force: true, recursive: true })),
  );
});

describe("third-party license generation", () => {
  it("collects production packages and custom asset notices", async () => {
    const fixture = await createFixture();
    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest).toEqual({
      schemaVersion: 1,
      entries: [
        {
          bundles: ["assets", "web"],
          kind: "custom",
          license: "CC-BY-4.0",
          name: "demo-asset",
          noticeText: "Asset notice text",
          sourceUrl: null,
          version: null,
        },
        {
          bundles: ["web"],
          kind: "package",
          license: "MIT",
          name: "demo-dependency",
          noticeText: "Demo MIT license text",
          sourceUrl: "https://github.com/example/demo-dependency",
          version: "1.2.3",
        },
      ],
    });
  });

  it("lists every package behind sibling symlinked bundled modules", async () => {
    const { dependencyRoot, root } = await createFixture();
    const otherRoot = NodePath.join(root, "node_modules", "other-dependency");
    await writeJson(NodePath.join(otherRoot, "package.json"), {
      name: "other-dependency",
      version: "2.0.0",
      license: "MIT",
    });
    await NodeFSP.writeFile(NodePath.join(otherRoot, "LICENSE"), "Other license\n", "utf8");
    await NodeFSP.writeFile(NodePath.join(otherRoot, "index.js"), "export {};\n", "utf8");
    const links = NodePath.join(root, "node_modules", ".links");
    await NodeFSP.mkdir(links);
    await NodeFSP.symlink(NodePath.join(dependencyRoot, "index.js"), NodePath.join(links, "a.js"));
    await NodeFSP.symlink(NodePath.join(otherRoot, "index.js"), NodePath.join(links, "b.js"));

    const manifest = await generateThirdPartyLicenseManifest({
      packageManifests: [],
      bundleName: "web",
      bundledModuleIds: [NodePath.join(links, "a.js"), NodePath.join(links, "b.js")],
    });

    expect(manifest.entries.map((entry) => entry.name)).toEqual([
      "demo-dependency",
      "other-dependency",
    ]);
  });

  it("fails when a production package has no distributable notice text", async () => {
    const fixture = await createFixture();
    await NodeFSP.rm(NodePath.join(fixture.dependencyRoot, "LICENSE"));

    await expect(
      generateThirdPartyLicenseManifest({
        configFile: fixture.configFile,
        packageManifests: [{ bundle: "web", path: fixture.appManifest }],
      }),
    ).rejects.toThrow("does not include a license or notice file");
  });

  it("names every project whose code the dictation keyboard uses", async () => {
    const manifest = await generateThirdPartyLicenseManifest({
      configFile: NodePath.resolve(import.meta.dirname, "../../third-party-licenses.config.json"),
      packageManifests: [],
      bundleName: "mobile",
    });
    const readme = await NodeFSP.readFile(
      NodePath.resolve(import.meta.dirname, "../../apps/keyboard/README.md"),
      "utf8",
    );
    const projects = [...readme.matchAll(/^\| \[[^\]]+\]\(([^)]+)\) *\| \(c\) (.+?) *\|/gmu)];
    expect(projects).toHaveLength(7);
    for (const [, url, holder] of projects) {
      const entry = manifest.entries.find(({ sourceUrl }) => sourceUrl === url);
      expect(entry?.noticeText).toContain(`Copyright (c) ${holder}`);
      expect(entry?.noticeText).toContain("Permission is hereby granted, free of charge");
    }
  });

  it("ships the notices of the dictation keyboard's word list", async () => {
    const manifest = await generateThirdPartyLicenseManifest({
      configFile: NodePath.resolve(import.meta.dirname, "../../third-party-licenses.config.json"),
      packageManifests: [],
      bundleName: "mobile",
    });
    const words = manifest.entries.find(({ name }) => name.startsWith("SCOWL word lists"));
    expect(words?.noticeText).toContain("Copyright 2000-2016 by Kevin Atkinson");
    expect(words?.noticeText).toContain("WordNet 1.6 Copyright 1997 by Princeton University");
    expect(words?.noticeText).toContain("Copyright 1993, Geoff Kuenning");
  });

  it("writes the notices as a page the web app can link to, when built and when served", async () => {
    const plugin = thirdPartyLicensesPlugin({
      configFile: NodePath.resolve(import.meta.dirname, "../../third-party-licenses.config.json"),
      packageManifests: [],
      bundleName: "web",
    });
    const emitted = new Map<string, string>();
    await (plugin.generateBundle as (...args: unknown[]) => Promise<void>).call(
      {
        emitFile: (file: { fileName: string; source: string }) =>
          emitted.set(file.fileName, file.source),
      },
      {},
      {},
    );
    const notices = emitted.get("third-party-notices.txt");
    expect(notices).toMatch(/^MeshRouter base code \(MIT\)$/mu);
    expect(notices).toMatch(/Copyright \(c\) 2026 [^\n]+ Inc\./u);
    expect(emitted.has("third-party-licenses.json")).toBe(true);

    type Middleware = (request: unknown, response: unknown, next: () => void) => void;
    let middleware: Middleware | undefined;
    (plugin.configureServer as (server: unknown) => void)({
      middlewares: { use: (handler: Middleware) => (middleware = handler) },
    });
    const headers = new Map<string, string>();
    const body = await new Promise<string>((resolve, reject) => {
      middleware?.(
        { url: "/third-party-notices.txt?x" },
        { setHeader: (name: string, value: string) => headers.set(name, value), end: resolve },
        () => reject(new Error("not served")),
      );
    });
    expect(headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(body).toBe(notices);
  });

  it("copies the notice into the Mac app", async () => {
    const mac = NodePath.resolve(import.meta.dirname, "../../apps/mac");
    const script = await NodeFSP.readFile(NodePath.join(mac, "build.sh"), "utf8");
    const source = /^cp (\S+) "\$app\/Contents\/Resources\/THIRD_PARTY_NOTICES\.txt"$/mu.exec(
      script,
    )?.[1];
    expect(source).toBeDefined();
    expect(await NodeFSP.readFile(NodePath.resolve(mac, source ?? ""), "utf8")).toContain(
      "Permission is hereby granted",
    );
  });

  it.each(["web", "mobile", "desktop"])(
    "ships the notice of the code we build on with the %s app",
    async (bundleName) => {
      const manifest = await generateThirdPartyLicenseManifest({
        configFile: NodePath.resolve(import.meta.dirname, "../../third-party-licenses.config.json"),
        packageManifests: [],
        bundleName,
      });
      const entry = manifest.entries.find(({ name }) => name === "MeshRouter base code");
      expect(entry?.noticeText).toMatch(/Copyright \(c\) 2026 [^\n]+ Inc\./u);
      expect(entry?.noticeText).toContain("Permission is hereby granted");
    },
  );

  it("states our own licence, with one copyright line, in both places", async () => {
    const [ours, served] = await Promise.all(
      ["../../LICENSE", "../../apps/web/public/license.txt"].map((file) =>
        NodeFSP.readFile(NodePath.resolve(import.meta.dirname, file), "utf8"),
      ),
    );
    expect(served).toBe(ours);
    expect(ours?.match(/^Copyright \(c\) .*$/gmu)).toEqual([
      "Copyright (c) 2026 Yuvan Shankar and MeshRouter contributors",
    ]);
  });
});
