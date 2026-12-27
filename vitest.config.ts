import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: [
      "tests/e2e/**",
      "tests/tms.db.integration.test.ts",
      "tests/tms.sandbox.live.test.ts",
      "tests/agent.db.integration.test.ts",
      "tests/voice.idempotency.test.ts",
      "tests/eval.db.integration.test.ts",
    ],
  },
});
