import { redactValue } from "./redact.js";

type LogLevel = "debug" | "info" | "warn" | "error";

const WEIGHTS: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function currentLevel(): LogLevel {
  const envLevel = process.env.LOG_LEVEL;
  if (envLevel === "debug" || envLevel === "info" || envLevel === "warn" || envLevel === "error") {
    return envLevel;
  }
  return "info";
}

function write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  if (WEIGHTS[level] < WEIGHTS[currentLevel()]) {
    return;
  }

  const record: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    service: "dellivery-backend",
    message: redactValue(message),
  };

  if (meta) {
    record.meta = redactValue(meta);
  }

  const serialized = JSON.stringify(record);
  if (level === "error") {
    process.stderr.write(`${serialized}\n`);
  } else {
    process.stdout.write(`${serialized}\n`);
  }
}

export const logger = {
  debug: (message: string, meta?: Record<string, unknown>) => write("debug", message, meta),
  info: (message: string, meta?: Record<string, unknown>) => write("info", message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => write("warn", message, meta),
  error: (message: string, meta?: Record<string, unknown>) => write("error", message, meta),
};
