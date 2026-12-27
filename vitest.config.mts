import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// A Windows shell can hand over "c:\..." for a folder whose real path is "C:\...". Vitest is
// then loaded under the first spelling and the tests' own import of it under the second: two
// copies, and every file fails with "failed to find the current suite". One alias joins them.
const cwd = process.cwd();
const sameVitest =
  cwd === realpathSync.native(cwd)
    ? []
    : [{ find: /^vitest$/, replacement: `${cwd}/node_modules/vitest/dist/index.js` }];

export default defineConfig({
  resolve: {
    alias: [
      { find: "@", replacement: fileURLToPath(new URL(".", import.meta.url)) },
      ...sameVitest,
    ],
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // A slow machine can need more than the default 5 seconds.
    testTimeout: 20_000,
  },
});
