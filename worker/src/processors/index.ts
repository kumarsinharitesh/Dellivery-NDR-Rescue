import type { BackgroundJob } from "@prisma/client";

export type JobProcessor = (job: BackgroundJob) => Promise<void>;

export const jobProcessors = new Map<string, JobProcessor>();

export function registerProcessor(jobType: string, handler: JobProcessor): void {
  jobProcessors.set(jobType, handler);
}

/**
 * Phase 1 processor registry shell.
 * Actual TMS polling, outreach, reminder, reconciliation, and voice processors
 * are plugged in during Phases 2–4.
 */
export function registerDefaultProcessors(): void {
  // No fake handlers registered yet.
}
