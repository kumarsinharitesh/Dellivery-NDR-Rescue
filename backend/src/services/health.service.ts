import { checkDatabaseConnection } from "../config/prisma.js";
import { getEnv } from "../config/env.js";
import { sseHub } from "../events/sseHub.js";

export interface HealthReport {
  status: "ok" | "degraded";
  service: string;
  version: string;
  environment: string;
  uptimeSec: number;
  timestamp: string;
  database: {
    connected: boolean;
    latencyMs: number;
    error?: string;
  };
  sseClients: number;
}

export async function getHealthReport(): Promise<HealthReport> {
  const env = getEnv();
  const db = await checkDatabaseConnection();
  return {
    status: db.connected ? "ok" : "degraded",
    service: "dellivery-ndr-rescue-backend",
    version: "0.1.0",
    environment: env.NODE_ENV,
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: db,
    sseClients: sseHub.activeClientCount(),
  };
}
