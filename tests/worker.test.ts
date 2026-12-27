import { describe, expect, it } from "vitest";
import { computeBackoffMs } from "../worker/src/jobs/queue.js";

describe("Phase 1 Worker Queue", () => {
  it("computes bounded exponential backoff for retries", () => {
    expect(computeBackoffMs(1, 2000, 60000)).toBe(2000);
    expect(computeBackoffMs(2, 2000, 60000)).toBe(4000);
    expect(computeBackoffMs(3, 2000, 60000)).toBe(8000);
    expect(computeBackoffMs(10, 2000, 60000)).toBe(60000);
  });
});
