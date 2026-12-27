import type { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { OutcomeExecutorService } from "../agents/outcomeExecutor.service.js";
import { ConversationOrchestrator } from "../agents/conversationOrchestrator.service.js";
import { getEnv } from "../config/env.js";
import type { SarvamClient } from "../integrations/sarvam/client.js";
import { getSarvamClient } from "../integrations/sarvam/index.js";
import { TmsClient } from "../integrations/tms/client.js";
import { PostgresTmsRateLimiter } from "../integrations/tms/rateLimiter.js";
import { decryptPii, encryptPii } from "../utils/crypto.js";
import { BadRequestError, NotFoundError } from "../utils/errors.js";
import { OptOutService } from "./optOut.service.js";
import { TmsIngestionService } from "./tmsIngestion.service.js";
import { TmsWriteService } from "./tmsWrite.service.js";

const DEFAULT_EVAL_TTL_MS = 60 * 60 * 1000; // 1 hour

export function computeTmsKeyFingerprint(apiKey: string): string {
  return crypto.createHash("sha256").update(apiKey, "utf8").digest("hex").slice(0, 16);
}

export interface EvalRuntimeDependencies {
  tmsFetchFn?: typeof fetch;
  sarvamClient?: SarvamClient;
  ttlMs?: number;
}

/**
 * Manages strictly isolated, encrypted per-conversation TMS API keys for
 * hidden evaluation endpoints (`/api/eval/*`).
 *
 * Security invariants:
 * - NEVER falls back to root `env.TMS_API_KEY`.
 * - ALWAYS binds to fixed `env.TMS_BASE_URL` (prevents SSRF).
 * - Encrypts the tenant key at rest with AES-256-GCM (`encryptPii`).
 * - Scopes shipments and opt-outs under `eval:<keyFingerprint>` tenantKey.
 * - Never exposes raw keys in responses, errors, or logs.
 */
export class EvalContextService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly deps: EvalRuntimeDependencies = {},
  ) {}

  private buildTenantTmsStack(apiKey: string, fingerprint: string) {
    const env = getEnv();
    const rateLimiter = new PostgresTmsRateLimiter(
      this.prisma,
      apiKey,
      env.TMS_RATE_LIMIT_PER_MIN,
    );
    const tmsClient = new TmsClient({
      baseUrl: env.TMS_BASE_URL,
      apiKey,
      timeoutMs: env.TMS_REQUEST_TIMEOUT_MS,
      maxRetries: env.TMS_MAX_RETRIES,
      rateLimiter,
      fetchFn: this.deps.tmsFetchFn,
    });
    const tenantKey = `eval:${fingerprint}`;
    const ingestion = new TmsIngestionService(this.prisma, tmsClient, tenantKey);
    const tmsWrite = new TmsWriteService(this.prisma, tmsClient);
    const optOut = new OptOutService(this.prisma, tmsWrite);
    const outcomeExecutor = new OutcomeExecutorService(this.prisma, tmsWrite, tmsClient);
    const sarvam = this.deps.sarvamClient ?? getSarvamClient();
    const orchestrator = new ConversationOrchestrator(
      this.prisma,
      sarvam,
      outcomeExecutor,
      optOut,
      tmsClient,
    );
    return { tmsClient, ingestion, tmsWrite, optOut, orchestrator, tenantKey };
  }

  async cleanupExpiredContexts(now: Date = new Date()): Promise<number> {
    const result = await this.prisma.evalConversationContext.deleteMany({
      where: { expiresAt: { lt: now } },
    });
    return result.count;
  }

  async startEvalConversation(input: {
    awb: string;
    tmsApiKey: string;
    correlationId?: string;
  }): Promise<{ conversationId: string; messages: Array<{ text: string }> }> {
    const trimmedKey = input.tmsApiKey.trim();
    const trimmedAwb = input.awb.trim();
    if (!trimmedKey) throw new BadRequestError("tms_api_key is required");
    if (!trimmedAwb) throw new BadRequestError("awb is required");

    const env = getEnv();
    const fingerprint = computeTmsKeyFingerprint(trimmedKey);
    const { ingestion, orchestrator } = this.buildTenantTmsStack(trimmedKey, fingerprint);

    // Fetch exact NDR for this AWB using ONLY the caller-supplied tenant key
    const ingested = await ingestion.syncByAwb(trimmedAwb, input.correlationId);
    if (ingested.length === 0) {
      throw new NotFoundError(`No NDR found for AWB ${trimmedAwb} under provided tenant key`);
    }

    const firstNdr = ingested[0];
    if (!firstNdr) {
      throw new NotFoundError(`No NDR found for AWB ${trimmedAwb} under provided tenant key`);
    }
    const started = await orchestrator.startConversationForNdr(firstNdr.ndrEventId);

    const expiresAt = new Date(Date.now() + (this.deps.ttlMs ?? DEFAULT_EVAL_TTL_MS));
    await this.prisma.evalConversationContext.upsert({
      where: { conversationId: started.conversationId },
      update: {
        awb: trimmedAwb,
        tmsKeyEnc: encryptPii(trimmedKey, env.APP_ENCRYPTION_KEY),
        tmsKeyFingerprint: fingerprint,
        expiresAt,
      },
      create: {
        conversationId: started.conversationId,
        awb: trimmedAwb,
        tmsKeyEnc: encryptPii(trimmedKey, env.APP_ENCRYPTION_KEY),
        tmsKeyFingerprint: fingerprint,
        expiresAt,
      },
    });

    const outbound = await this.prisma.message.findMany({
      where: { conversationId: started.conversationId, direction: "OUTBOUND" },
      orderBy: { createdAt: "asc" },
      select: { bodyRedacted: true },
    });

    return {
      conversationId: started.conversationId,
      messages: outbound.map((m) => ({ text: m.bodyRedacted })),
    };
  }

  async sendEvalMessage(input: {
    conversationId: string;
    text: string;
    correlationId?: string;
  }): Promise<{ messages: Array<{ text: string }> }> {
    const trimmedText = input.text.trim();
    if (!trimmedText) throw new BadRequestError("text is required");

    const ctx = await this.prisma.evalConversationContext.findUnique({
      where: { conversationId: input.conversationId },
    });
    if (!ctx) {
      throw new NotFoundError("Evaluation conversation not found");
    }
    if (ctx.expiresAt.getTime() < Date.now()) {
      throw new NotFoundError("Evaluation conversation context has expired");
    }

    const env = getEnv();
    const tenantApiKey = decryptPii(ctx.tmsKeyEnc, env.APP_ENCRYPTION_KEY);
    if (!tenantApiKey) {
      throw new NotFoundError("Evaluation tenant context is unavailable");
    }

    // Reconstruct the exact tenant-scoped stack — never mixes keys or uses root env.TMS_API_KEY
    const { orchestrator } = this.buildTenantTmsStack(tenantApiKey, ctx.tmsKeyFingerprint);
    const turn = await orchestrator.handleCustomerMessage({
      conversationId: input.conversationId,
      messageText: trimmedText,
      correlationId: input.correlationId,
    });

    const messages = turn.replyText ? [{ text: turn.replyText }] : [];
    return { messages };
  }
}
