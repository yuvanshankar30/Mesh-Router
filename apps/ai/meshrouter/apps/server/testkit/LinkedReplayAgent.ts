// oxlint-disable effecttsgo/node-builtin-import -- standalone ACP subprocess for the linked server test
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { runAgent } from "../scripts/dev-replay-agent.ts";
import { mcpToolSession } from "../src/mcp/AcpMcpStdioBridge.ts";

const [, , role, port, project] = process.argv;
const request = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      tool: Schema.String,
      args: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
);
const response = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

runAgent(async (cwd, prompt) => {
  const socket = NodeNet.connect(Number(port), "127.0.0.1");
  process.stdin.once("end", () => socket.destroy());
  try {
    if (role === "lead") {
      const lines = NodeReadline.createInterface({ input: socket });
      const endpoint = process.env.MESH_ACP_MCP_ENDPOINT!;
      const authorization = process.env.MESH_ACP_MCP_AUTHORIZATION!;
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const tools = yield* mcpToolSession({
              endpoint,
              authorization,
              clientName: "linked-replay",
            });
            socket.write("lead\n");
            const requests = lines[Symbol.asyncIterator]();
            while (true) {
              const line = yield* Effect.promise(() => requests.next());
              if (line.done) break;
              const { tool, args } = yield* request(line.value);
              const result = yield* tools.call(tool, args);
              socket.write((yield* response(result)) + "\n");
            }
          }),
        ),
      );
      return;
    }
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    if (
      role !== "helper" ||
      !project ||
      NodeFS.realpathSync(git("rev-parse", "--path-format=absolute", "--git-common-dir")) !==
        NodeFS.realpathSync(NodePath.join(project, ".git")) ||
      NodeFS.realpathSync(cwd) === NodeFS.realpathSync(project)
    ) {
      throw new Error("Expected a worktree of the helper project.");
    }
    const pause = JSON.stringify(prompt).includes("hold-before-reply");
    NodeFS.writeFileSync(NodePath.join(cwd, "work.txt"), pause ? "partial" : "finished");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.com",
      "commit",
      "-am",
      "Edit work.txt",
    );
    socket.write(
      JSON.stringify({
        threadId: process.env.MESHROUTER_THREAD_ID,
        commit: git("rev-parse", "HEAD"),
        pause,
      }) + "\n",
    );
    if (pause) await new Promise<void>((resolve) => socket.once("close", () => resolve()));
  } finally {
    socket.end();
  }
});
