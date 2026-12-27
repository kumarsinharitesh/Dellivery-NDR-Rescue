import type { Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../utils/logger.js";
import { redactValue } from "../utils/redact.js";

interface SseClient {
  id: string;
  channel: string;
  res: Response;
}

class SseHub {
  private clients = new Map<string, SseClient>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.heartbeatTimer = setInterval(() => this.sendHeartbeat(), 25_000);
    this.heartbeatTimer.unref?.();
  }

  subscribe(channel: string, res: Response): string {
    const id = uuidv4();
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    this.clients.set(id, { id, channel, res });
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId: id, channel })}\n\n`);

    res.on("close", () => {
      this.clients.delete(id);
      logger.debug("SSE client disconnected", { clientId: id, channel });
    });

    return id;
  }

  publish(channel: string, event: string, payload: unknown): number {
    const safePayload = redactValue(payload);
    const frame = `event: ${event}\ndata: ${JSON.stringify(safePayload)}\n\n`;
    let delivered = 0;
    for (const client of this.clients.values()) {
      if (client.channel === channel || client.channel === "*") {
        client.res.write(frame);
        delivered += 1;
      }
    }
    return delivered;
  }

  activeClientCount(): number {
    return this.clients.size;
  }

  private sendHeartbeat(): void {
    for (const client of this.clients.values()) {
      client.res.write(`: heartbeat ${Date.now()}\n\n`);
    }
  }

  closeAll(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.clients.values()) {
      client.res.end();
    }
    this.clients.clear();
  }
}

export const sseHub = new SseHub();
