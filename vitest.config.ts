import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // The Sable regression's comparison helpers are tested here too: they
    // run without Foundry (test/regressions/support).
    include: ["src/**/*.test.ts", "test/regressions/**/*.test.ts", "scripts/release/**/*.test.ts"],
  },
});
