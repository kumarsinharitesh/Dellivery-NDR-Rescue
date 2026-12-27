export interface SchedulerTask {
  name: string;
  intervalMs: number;
  run: () => Promise<void>;
}

export class WorkerScheduler {
  private timers: NodeJS.Timeout[] = [];

  start(tasks: SchedulerTask[]): void {
    for (const task of tasks) {
      const timer = setInterval(() => {
        void task.run();
      }, task.intervalMs);
      timer.unref?.();
      this.timers.push(timer);
    }
  }

  stop(): void {
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers = [];
  }
}
