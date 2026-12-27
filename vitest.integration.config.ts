import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "tests/tms.db.integration.test.ts",
      "tests/tms.sandbox.live.test.ts",
      "tests/agent.db.integration.test.ts",
      "tests/voice.idempotency.test.ts",
      "tests/eval.db.integration.test.ts",
    ],
    fileParallelism: false,
  },
});
