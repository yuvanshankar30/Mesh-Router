import "vite-plus/test/config";
import { defineConfig } from "vite-plus";

import { testWorkerLimit } from "./src/testing/workerLimit.ts";

// The cached `vp run` task borrows the root vite.config.ts. The `test` block gives a bare
// `vp test run` in this folder the same setup files and time limits; the rest stays only there.
export default defineConfig({
  run: {
    tasks: {
      test: {
        command: "vp test run --config ../../vite.config.ts --dir .",
        cache: {
          // Vitest reads and rewrites these caches while running otherwise unchanged tests.
          input: [{ auto: true }, "!**/node_modules/.vite/**", "!**/node_modules/.vitest-cache/**"],
          output: [],
          untrackedEnv: ["GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"],
        },
      },
    },
  },
  test: {
    ...testWorkerLimit(),
    environment: "node",
    hookTimeout: 60_000,
    testTimeout: 60_000,
    setupFiles: [
      "./src/testing/longTempDir.ts",
      "./src/testing/providerEnv.ts",
      "./src/testing/gitEnv.ts",
      "./src/testing/i18n.ts",
    ],
  },
});
