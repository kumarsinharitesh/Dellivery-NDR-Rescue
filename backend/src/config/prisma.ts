import { PrismaClient } from "@prisma/client";

declare global {
  var __delliveryPrisma: PrismaClient | undefined;
}

export function getPrisma(): PrismaClient {
  if (!globalThis.__delliveryPrisma) {
    globalThis.__delliveryPrisma = new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
  }
  return globalThis.__delliveryPrisma;
}

export async function checkDatabaseConnection(timeoutMs = 2_500): Promise<{ connected: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      getPrisma().$queryRaw`SELECT 1`,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Database check timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return { connected: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      connected: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : "Database connection failed",
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function disconnectPrisma(): Promise<void> {
  if (globalThis.__delliveryPrisma) {
    await globalThis.__delliveryPrisma.$disconnect();
    globalThis.__delliveryPrisma = undefined;
  }
}
