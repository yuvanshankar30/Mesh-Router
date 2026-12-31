// oxlint-disable effecttsgo/node-builtin-import -- The worker threads belong to a whole Node process, so the test starts one.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@meshrouter/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

const isWindows = HostProcess.Platform.defaultValue() === "win32";

/** Holds four worker threads on a pipe nobody writes to, then asks for one more disk read. */
const probe = (start: string, env: Record<string, string> = {}) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "mesh-worker-threads-test-"));
  try {
    const pipe = NodePath.join(dir, "pipe");
    NodeChildProcess.execFileSync("mkfifo", [pipe]);
    const script = `
      import * as fs from "node:fs";
      import { startWorkerThreads } from ${JSON.stringify(new URL("./workerThreads.ts", import.meta.url).href)};
      ${start}
      for (let i = 0; i < 4; i++) fs.open(pipe, "r", () => {});
      const answer = (read) => {
        fs.writeSync(1, JSON.stringify({ read, size: process.env.UV_THREADPOOL_SIZE ?? null }));
        process.kill(process.pid, "SIGKILL");
      };
      fs.stat(".", () => answer(true));
      setTimeout(answer, 2_000, false);
    `;
    const { stdout } = NodeChildProcess.spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", `const pipe = ${JSON.stringify(pipe)};${script}`],
      { encoding: "utf8", env: { PATH: process.env.PATH, ...env } },
    );
    return JSON.parse(stdout) as { read: boolean; size: string | null };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

describe.skipIf(isWindows)("startWorkerThreads", () => {
  it("keeps disk reads going while four are stuck, and hides the size from child processes", () => {
    expect(probe("")).toEqual({ read: false, size: null });
    expect(probe("startWorkerThreads();")).toEqual({ read: true, size: null });
  });

  it("leaves a size the user set alone", () => {
    expect(probe("startWorkerThreads();", { UV_THREADPOOL_SIZE: "4" })).toEqual({
      read: false,
      size: "4",
    });
  });
});
