import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

// What keeps the app's opening short is spread over three files that nothing else ties together.
const source = (path: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("modules run at launch", () => {
  it("runs a module when it is first used", () => {
    expect(source("../metro.config.js")).toContain("inlineRequires: true");
  });

  it("reads no screen but Home while the navigator is built", () => {
    const eager = [...source("./Stack.tsx").matchAll(/^\s+screen: (\w+),$/gmu)].map(
      (match) => match[1],
    );
    expect(eager.toSorted()).toEqual(["NotFoundScreen", "WorkspaceRootScreen"]);
  });

  it("sets what removes the last account's computers before it asks who is signed in", () => {
    const app = source("./App.tsx");
    const hooks = app.indexOf("\ninstallDirectComputerHooks();");
    expect(hooks).toBeGreaterThan(0);
    expect(hooks).toBeLessThan(app.indexOf("\n  installGateSession(),"));
  });

  it("covers a sign-out from outside the tree that it closes", () => {
    const [, gate = ""] = source("./App.tsx").split("function GateContent()");
    const [content, tree] = gate.split("function AppContent(");
    expect(content).toContain("<SignOutCover />");
    expect(tree).not.toContain("SignOutCover");
  });

  // Metro drops a bare import of a module that the same file also imports a name from.
  it("still runs the modules that register at load", () => {
    const app = source("./App.tsx");
    expect(app).toContain('import "./state/use-selected-thread-requests";');
    expect(app).toContain('import "@meshrouter/client-runtime/highlighting-extensions";');
  });
});
