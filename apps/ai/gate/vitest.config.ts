import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    // protocol.test.ts runs the iPhone's own file, without the iPhone app's packages.
    alias: { "gt-react-native": fileURLToPath(new URL("test/gt-stub.ts", import.meta.url)) },
  },
});
