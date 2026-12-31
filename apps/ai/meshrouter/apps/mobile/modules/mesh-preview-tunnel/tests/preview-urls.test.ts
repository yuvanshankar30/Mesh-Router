import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { expect, it } from "vite-plus/test";

function compile(folder: string) {
  const program = NodePath.join(folder, "urls");
  const file = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));
  NodeChildProcess.execFileSync(
    "xcrun",
    [
      "swiftc",
      "-parse-as-library",
      file("../ios/MeshPreviewUrls.swift"),
      file("./urls.swift"),
      "-o",
      program,
    ],
    { stdio: "pipe" },
  );
  return (...args: string[]) =>
    NodeChildProcess.execFileSync(program, args, { encoding: "utf8" }).trimEnd().split("\n");
}

// The stand-in for localhost, and the ways a page can write it.
const HOST = "mesh.test";
const encoded = (text: string) =>
  Array.from(text, (character) => `%${character.charCodeAt(0).toString(16)}`).join("");

// The functions are Swift, so this compiles and runs them on a Mac.
it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
  "puts localhost back for a sign-in page, and sorts the preview's other links",
  () => {
    using folder = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "mesh-urls-"));
    const run = compile(folder.path);

    expect(
      run(
        "https://id.example.com/authorize?redirect_uri=http://mesh.test:5173/done&state=1",
        "https://id.example.com/authorize?redirect_uri=http%3A%2F%2Fmesh.test%3A5173%2Fdone",
        `https://id.example.com/?redirect=http%3A%2F%2F${HOST.replace(".", "%2E")}%3A3000&state=%2F%3D`,
        `https://id.example.com/?next=${encoded(HOST.slice(0, 2).toUpperCase())}${HOST.slice(2).replace(".", "%252e")}%2Fdone`,
        `https://id.example.com/a?next=http%253A%252F%252F${HOST.toUpperCase()}%253A3000#from=${HOST}`,
      ),
    ).toEqual([
      "https://id.example.com/authorize?redirect_uri=http://localhost:5173/done&state=1 web -",
      "https://id.example.com/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A5173%2Fdone web -",
      "https://id.example.com/?redirect=http%3A%2F%2Flocalhost%3A3000&state=%2F%3D web -",
      "https://id.example.com/?next=localhost%2Fdone web -",
      "https://id.example.com/a?next=http%253A%252F%252Flocalhost%253A3000#from=localhost web -",
    ]);

    // Left as they are: the stand-in's own pages, loopback, the host itself and plain pages.
    expect(
      run(
        "http://mesh.test:5173/a?back=http://mesh.test:5173",
        "http://localhost:5173/a?back=mesh.test",
        "http://127.0.0.1/a?back=mesh.test",
        "https://mesh.test.example.com/path",
        "https://example.com/?q=localhost",
        "about:blank",
        "mailto:someone@example.com?body=mesh.test",
        "tel:+15550100",
      ),
    ).toEqual([
      "- web -",
      "- web -",
      "- web -",
      "- web -",
      "- web -",
      "- - -",
      "- - app",
      "- - app",
    ]);

    expect(run()).toEqual([
      "[0.0, 0.0, 0.05, 0.3, 0.95, 1.0, 1.0]",
      "[true, false, false, true]",
      '["localhost", "localhost", "example.com", ""]',
      "[true, true, false, false]",
    ]);
  },
);
