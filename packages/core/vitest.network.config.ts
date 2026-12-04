import { defineConfig } from "vitest/config";

// Talks to the real drand network. Run with: npm run test:network -w @postdated/core
export default defineConfig({
  test: {
    include: ["test/**/*.network.test.ts"],
    testTimeout: 60_000,
  },
});
