import { logger } from "../../utils/logger.js";
import { computeJitteredBackoffMs, parseRetryAfterMs } from "../tms/retry.js";
import {
  SARVAM_AGENT_DECISION_JSON_SCHEMA,
  agentDecisionSchema,
  sarvamChatResponseSchema,
  type AgentDecision,
  type SarvamUsage,
} from "./schemas.js";

export interface SarvamMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface SarvamClientConfig {
  baseUrl?: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
}

export interface SarvamDecisionResult {
  decision: AgentDecision;
  model: string;
  usage: SarvamUsage | null;
  usageReported: boolean;
  latencyMs: number;
  attempts: number;
}

export type SarvamErrorKind =
  | "MISSING_CREDENTIALS"
  | "INVALID_MODEL"
  | "RATE_LIMITED"
  | "TRANSIENT_5XX"
  | "TIMEOUT"
  | "CLIENT_4XX"
  | "INVALID_OUTPUT";

export class SarvamApiError extends Error {
  public readonly kind: SarvamErrorKind;
  public readonly statusCode: number | null;
  public readonly latencyMs: number;
  public readonly usage: SarvamUsage | null;

  constructor(
    message: string,
    options: {
      kind: SarvamErrorKind;
      statusCode?: number | null;
      latencyMs?: number;
      usage?: SarvamUsage | null;
    },
  ) {
    super(message);
    this.name = "SarvamApiError";
    this.kind = options.kind;
    this.statusCode = options.statusCode ?? null;
    this.latencyMs = options.latencyMs ?? 0;
    this.usage = options.usage ?? null;
  }
}

const REQUIRED_MODEL = "sarvam-105b";
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const CONTROL_TOKEN_BLEED_REGEX = /<\/?arg_[^>]*>|<\|[^|>]+\|>|<\/?think>|<\/?tool_call>/i;

/**
 * Deterministically strips leaked LLM special/control tokens (e.g. `</arg_key><|assistant|>`)
 * observed live in sarvam-105b responses so raw markup never reaches customers.
 */
export function sanitizeModelReplyText(text: string): string {
  const cut = text.split(CONTROL_TOKEN_BLEED_REGEX)[0] ?? text;
  return cut.replace(/\s*\{\s*$/, "").trim();
}

export class SarvamClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(config: SarvamClientConfig) {
    const model = config.model ?? REQUIRED_MODEL;
    if (model !== REQUIRED_MODEL) {
      throw new SarvamApiError(`Only '${REQUIRED_MODEL}' is permitted; received '${model}'.`, {
        kind: "INVALID_MODEL",
      });
    }
    this.baseUrl = (config.baseUrl ?? "https://api.sarvam.ai").replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.model = model;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.maxRetries = config.maxRetries ?? 2;
    this.fetchFn = config.fetchFn ?? fetch;
    this.sleepFn = config.sleepFn ?? defaultSleep;
  }

  /**
   * Calls Sarvam V2 `/v2/chat/completions` strictly with `sarvam-105b` and
   * JSON Schema structured outputs, then re-validates with Zod.
   * Never logs prompts, responses, or API keys.
   */
  async generateDecision(
    messages: SarvamMessage[],
    options: { correlationId?: string; maxTokens?: number; temperature?: number } = {},
  ): Promise<SarvamDecisionResult> {
    if (!this.apiKey) {
      throw new SarvamApiError("SARVAM_API_KEY is not configured", {
        kind: "MISSING_CREDENTIALS",
      });
    }

    const startTotal = Date.now();
    const endpoint = `${this.baseUrl}/v2/chat/completions`;
    let lastError: SarvamApiError | null = null;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchFn(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "api-subscription-key": this.apiKey,
            ...(options.correlationId ? { "X-Correlation-Id": options.correlationId } : {}),
          },
          body: JSON.stringify({
            model: this.model,
            messages,
            max_tokens: options.maxTokens ?? 600,
            temperature: options.temperature ?? 0.1,
            response_format: {
              type: "json_schema",
              json_schema: SARVAM_AGENT_DECISION_JSON_SCHEMA,
            },
          }),
          signal: controller.signal,
        });

        clearTimeout(timer);
        const latencyMs = Date.now() - startTotal;

        if (!res.ok) {
          const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
          if (res.status === 429) {
            lastError = new SarvamApiError(`Sarvam rate limited (HTTP 429)`, {
              kind: "RATE_LIMITED",
              statusCode: 429,
              latencyMs,
            });
            if (attempt <= this.maxRetries) {
              const waitMs = retryAfterMs ?? computeJitteredBackoffMs(attempt, 1_000, 10_000);
              logger.warn("Sarvam 105B rate limited; backing off", {
                correlationId: options.correlationId,
                attempt,
                waitMs,
              });
              await this.sleepFn(waitMs);
              continue;
            }
            throw lastError;
          }

          if (res.status >= 500) {
            lastError = new SarvamApiError(`Sarvam server error (HTTP ${res.status})`, {
              kind: "TRANSIENT_5XX",
              statusCode: res.status,
              latencyMs,
            });
            if (attempt <= this.maxRetries) {
              const waitMs = computeJitteredBackoffMs(attempt, 600, 8_000);
              logger.warn("Sarvam 105B transient 5xx; retrying", {
                correlationId: options.correlationId,
                statusCode: res.status,
                attempt,
                waitMs,
              });
              await this.sleepFn(waitMs);
              continue;
            }
            throw lastError;
          }

          throw new SarvamApiError(`Sarvam rejected request (HTTP ${res.status})`, {
            kind: "CLIENT_4XX",
            statusCode: res.status,
            latencyMs,
          });
        }

        const rawJson = await res.json();
        const envelopeParsed = sarvamChatResponseSchema.safeParse(rawJson);
        if (!envelopeParsed.success) {
          throw new SarvamApiError("Sarvam response envelope failed validation", {
            kind: "INVALID_OUTPUT",
            statusCode: res.status,
            latencyMs,
          });
        }

        const envelope = envelopeParsed.data;
        const content = envelope.choices[0]?.message.content;
        if (!content) {
          throw new SarvamApiError("Sarvam returned empty message content", {
            kind: "INVALID_OUTPUT",
            statusCode: res.status,
            latencyMs,
            usage: envelope.usage ?? null,
          });
        }

        let contentJson: unknown;
        try {
          contentJson = JSON.parse(content);
        } catch {
          lastError = new SarvamApiError("Sarvam returned non-JSON structured content", {
            kind: "INVALID_OUTPUT",
            statusCode: res.status,
            latencyMs,
            usage: envelope.usage ?? null,
          });
          if (attempt <= this.maxRetries) {
            logger.warn("Sarvam returned malformed JSON; retrying within bound", {
              correlationId: options.correlationId,
              attempt,
            });
            continue;
          }
          throw lastError;
        }

        const decisionParsed = agentDecisionSchema.safeParse(contentJson);
        if (!decisionParsed.success) {
          const invalidPaths = decisionParsed.error.issues.map((i) => i.path.join("."));
          logger.warn("Sarvam structured output failed Zod validation", {
            correlationId: options.correlationId,
            invalidPaths,
          });
          throw new SarvamApiError(
            `Sarvam structured output validation failed: ${invalidPaths.join(", ")}`,
            {
              kind: "INVALID_OUTPUT",
              statusCode: res.status,
              latencyMs,
              usage: envelope.usage ?? null,
            },
          );
        }

        logger.info("Sarvam 105B turn completed", {
          correlationId: options.correlationId,
          model: envelope.model ?? this.model,
          latencyMs,
          attempt,
          reportedUsageTotal: envelope.usage?.total_tokens ?? null,
        });

        const cleanedReply = sanitizeModelReplyText(decisionParsed.data.response_text);
        const cleanedDecision: AgentDecision = {
          ...decisionParsed.data,
          response_text: cleanedReply || decisionParsed.data.response_text.trim(),
        };

        return {
          decision: cleanedDecision,
          model: envelope.model ?? this.model,
          usage: envelope.usage ?? null,
          usageReported: Boolean(envelope.usage),
          latencyMs,
          attempts: attempt,
        };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof SarvamApiError) {
          throw err;
        }
        const latencyMs = Date.now() - startTotal;
        const isTimeout = err instanceof Error && err.name === "AbortError";
        lastError = new SarvamApiError(
          isTimeout ? "Sarvam request timed out" : "Sarvam connection error",
          {
            kind: "TIMEOUT",
            statusCode: null,
            latencyMs,
          },
        );
        if (attempt <= this.maxRetries) {
          await this.sleepFn(computeJitteredBackoffMs(attempt, 600, 6_000));
          continue;
        }
        throw lastError;
      }
    }

    throw lastError ?? new SarvamApiError("Sarvam request failed", { kind: "TRANSIENT_5XX" });
  }
}
