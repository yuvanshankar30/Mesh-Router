// oxlint-disable effecttsgo/node-builtin-import -- Runs before the CLI runtime starts.
import * as NodeFS from "node:fs";

const SERVER_WORKER_THREADS = 16;

/**
 * Starts Node's shared worker threads, which do disk reads, name lookups and socket compression.
 * With Node's default of 4, four slow disk calls hold up every connecting client. Call it before
 * the process's first asynchronous disk call, since Node starts the threads only once. A size
 * the user set wins. Windows reads the size only from the environment the process started with.
 */
export function startWorkerThreads(): void {
  if (process.env.UV_THREADPOOL_SIZE !== undefined) return;
  process.env.UV_THREADPOOL_SIZE = String(SERVER_WORKER_THREADS);
  // Queues the first job, which starts the threads before this call returns.
  NodeFS.stat(".", () => {});
  // Agents, terminals and tools started by the server keep their own default.
  delete process.env.UV_THREADPOOL_SIZE;
}
