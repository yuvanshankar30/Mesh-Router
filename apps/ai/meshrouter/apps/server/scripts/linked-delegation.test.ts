// oxlint-disable effecttsgo/node-builtin-import -- two isolated CLI servers and their real Git worktrees
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import { expect, it, onTestFinished } from "vite-plus/test";

import { RECORDER } from "../testkit/LoopbackOnly.ts";

const bin = NodePath.resolve(import.meta.dirname, "../src/bin.ts");
const agent = NodePath.resolve(import.meta.dirname, "../testkit/LinkedReplayAgent.ts");
const listen = async (server: NodeNet.Server) => {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return (server.address() as NodeNet.AddressInfo).port;
};

const stop = async (child: NodeChildProcess.ChildProcess) => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGKILL");
  await exited;
};

it("returns a linked helper's commit once and lets the lead retry after a crash", async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "linked-"));
  const children = new Set<NodeChildProcess.ChildProcess>();
  const sockets = new Set<NodeNet.Socket>();
  const control = NodeNet.createServer();
  onTestFinished(async () => {
    for (const socket of sockets) socket.destroy();
    control.close();
    await Promise.all([...children].map(stop));
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
  const controlPort = await listen(control);
  const lead = Promise.withResolvers<NodeNet.Socket>();
  const started = Promise.withResolvers<void>();
  const runs: Array<{ threadId: string; commit: string; pause: boolean }> = [];
  control.on("connection", (socket) => {
    sockets.add(socket);
    const lines = NodeReadline.createInterface({ input: socket });
    lines.once("line", (line) => {
      lines.close();
      if (line === "lead") lead.resolve(socket);
      else {
        runs.push(JSON.parse(line));
        started.resolve();
      }
    });
  });
  const tools = NodePath.join(dir, "bin");
  NodeFS.mkdirSync(tools);
  NodeFS.symlinkSync(process.execPath, NodePath.join(tools, "node"));
  const recorder = NodePath.join(dir, "loopback.mjs");
  NodeFS.writeFileSync(recorder, RECORDER);
  const env = {
    NODE_OPTIONS: `--import=${NodeURL.pathToFileURL(recorder).href}`,
    PATH: [tools, "/usr/bin", "/bin"].join(NodePath.delimiter),
    HOME: dir,
    TMPDIR: dir,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (cwd: string, ...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const origin = NodePath.join(dir, "origin");
  git(dir, "init", "-b", "main", origin);
  NodeFS.writeFileSync(NodePath.join(origin, "work.txt"), "base");
  git(origin, "add", "work.txt");
  git(
    origin,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.com",
    "commit",
    "-m",
    "Base",
  );

  const machine = async (role: string) => {
    const home = NodePath.join(dir, role);
    const project = NodePath.join(home, "project");
    const data = NodePath.join(home, "data");
    NodeFS.mkdirSync(NodePath.join(data, "userdata"), { recursive: true });
    git(home, "clone", origin, project);
    const reservation = NodeNet.createServer();
    const port = await listen(reservation);
    reservation.close();
    const provider = (commandPath: string) => ({
      driver: "acpRegistry",
      displayName: "Replay " + role,
      config: {
        source: "local",
        customModels: ["multi-turn"],
        commandPath,
        commandArgs: [agent, role, String(controlPort), project],
      },
    });
    NodeFS.writeFileSync(
      NodePath.join(data, "userdata/settings.json"),
      JSON.stringify({
        environmentName: role,
        providerInstances: {
          fixture: provider(process.execPath),
          missingTool: provider(NodePath.join(home, "no-such-tool")),
        },
      }),
    );
    const options = {
      cwd: project,
      env: {
        ...env,
        HOME: home,
        USERPROFILE: home,
        TMPDIR: home,
        MESHROUTER_HOME: data,
        MESHROUTER_HOST: "127.0.0.1",
        MESHROUTER_PORT: String(port),
        MESHROUTER_NO_BROWSER: "1",
        MESHROUTER_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
        MESHROUTER_PORT_DISCOVERY: "0",
      },
    };
    const cli = (args: string[], input = "") =>
      new Promise<string>((resolve, reject) => {
        const child = NodeChildProcess.execFile(
          process.execPath,
          [bin, ...args],
          options,
          (error, stdout) => {
            if (error)
              reject(
                new Error(args.slice(0, 2).join(" ") + " failed with exit code " + error.code),
              );
            else resolve(stdout);
          },
        );
        children.add(child);
        child.stdin?.end(input);
      });
    const start = async () => {
      const child = NodeChildProcess.spawn(process.execPath, [bin], {
        ...options,
        stdio: ["ignore", "pipe", "ignore"],
      });
      children.add(child);
      const pairing = await new Promise<string>((resolve, reject) => {
        const lines = NodeReadline.createInterface({ input: child.stdout });
        lines.on("line", (line) => {
          const url = /pairingUrl: (\S+)/.exec(line)?.[1];
          if (url) resolve(new URLSearchParams(new URL(url).hash.slice(1)).get("token")!);
        });
        child.once("exit", (code) => reject(new Error(role + " exited " + code)));
      });
      return { child, pairing };
    };
    return { project, cli, start, url: "http://127.0.0.1:" + port };
  };

  const b = await machine("helper");
  const peer = await b.start();
  const a = await machine("lead");
  await a.start();
  await a.cli(["project", "add", a.project]);
  const addProject = async (path: string) => {
    const added = await b.cli(["project", "add", path]);
    const id = /Added project (\S+)/.exec(added)?.[1];
    if (!id) throw new Error("Missing project ID");
    return id;
  };
  const projectId = await addProject(b.project);
  const unborn = NodePath.join(dir, "empty");
  git(dir, "init", "-b", "main", unborn);
  const emptyProjectId = await addProject(unborn);
  const link = await a.cli(
    ["environment", "link", "--from", "-", "--access", "full-access"],
    b.url + " " + peer.pairing + "\n",
  );
  const environmentId = /linked .*?\(([^)]+)\)/.exec(link)?.[1];
  if (!environmentId) throw new Error("Missing linked environment ID");
  NodeFS.writeFileSync(NodePath.join(a.project, "work.txt"), "local edits");
  await a.cli([
    "thread",
    "start",
    a.project,
    "Delegate to helper",
    "--local",
    "--provider",
    "fixture",
    "--model",
    "multi-turn",
  ]);
  const socket = await lead.promise;
  const lines = NodeReadline.createInterface({ input: socket })[Symbol.asyncIterator]();
  const call = async (tool: string, args: object) => {
    socket.write(JSON.stringify({ tool, args }) + "\n");
    const line = await lines.next();
    if (line.done) throw new Error("Lead closed before " + tool);
    const result = JSON.parse(line.value);
    return result.isError
      ? result.content[0].text
      : (result.structuredContent ?? JSON.parse(result.content[0].text));
  };
  await call("orchestrator_capabilities", { environmentId, refresh: true });
  const target = { environmentId, projectId, providerInstanceId: "fixture", model: "multi-turn" };
  const input = {
    target,
    task: "Edit work.txt. hold-before-reply",
    isolation: "worktree",
    clientRequestId: "original",
  };
  for (const [override, problem] of [
    [{ projectId: "missing-project" }, /Project missing-project/],
    [{ projectId: emptyProjectId }, /base branch HEAD/],
    [{ providerInstanceId: "absent" }, /Account absent/],
    [{ providerInstanceId: "missingTool" }, /executable|not installed|no-such-tool/i],
  ] as const) {
    const result = await call("delegate_task", { ...input, target: { ...target, ...override } });
    expect(result).toMatch(/Nothing was started/);
    expect(result).toMatch(problem);
  }
  const task = await call("delegate_task", input);
  expect(task).toMatchObject({ workState: "working" });
  await started.promise;
  expect(runs).toMatchObject([{ threadId: task.remoteChild.threadId, pause: true }]);
  await stop(peer.child);
  const status = { taskId: task.taskId };
  expect(await call("task_status", status)).toMatchObject({
    workState: "working",
    summary: expect.stringContaining("offline"),
  });
  expect(git(a.project, "branch", "--list", "meshrouter/delegated/*")).toBe("");
  expect(await call("delegate_task", input)).toMatchObject({
    ...status,
    summary: expect.stringContaining("offline"),
  });
  await b.start();
  const interrupted = await call("delegate_task", { ...input, mode: "wait", timeoutMs: 30000 });
  expect(interrupted).toMatchObject({
    ...status,
    workState: "result_available",
    status: expect.stringMatching(/cancelled|failed|interrupted/),
  });
  expect(runs).toHaveLength(1);
  expect(git(a.project, "branch", "--list", "meshrouter/delegated/*")).toBe("");
  await call("orchestrator_capabilities", { environmentId, refresh: true });
  const retry = await call("delegate_task", {
    ...input,
    mode: "wait",
    timeoutMs: 30000,
    task: "Edit work.txt.",
    clientRequestId: "retry",
  });
  expect(retry).toMatchObject({
    status: "completed",
    workState: "result_available",
    summary: expect.stringContaining("first fixture turn complete"),
  });
  expect(await call("task_status", { taskId: retry.taskId })).toMatchObject({
    status: "completed",
    summary: retry.summary,
  });
  expect(runs).toHaveLength(2);
  expect(runs[1]?.threadId).toBe(retry.remoteChild.threadId);
  const branch = /Returned branch: (meshrouter\/delegated\/[a-f0-9]+)\./.exec(retry.summary)?.[1];
  if (!branch) throw new Error("Missing returned branch");
  expect(git(a.project, "rev-parse", branch)).toBe(runs[1]?.commit);
  expect(git(a.project, "show", branch + ":work.txt")).toBe("finished");
  expect(git(a.project, "branch", "--show-current")).toBe("main");
  expect(NodeFS.readFileSync(NodePath.join(a.project, "work.txt"), "utf8")).toBe("local edits");
});
