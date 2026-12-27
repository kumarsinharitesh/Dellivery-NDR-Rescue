import { z } from "zod";
import { logger } from "../../utils/logger.js";
import type { RateLimiterPort } from "./rateLimiter.js";
import {
  TmsApiError,
  classifyHttpStatus,
  computeJitteredBackoffMs,
  parseRetryAfterMs,
} from "./retry.js";
import {
  tmsMutationResponseSchema,
  tmsNdrItemSchema,
  tmsNdrListResponseSchema,
  tmsPincodeResponseSchema,
  tmsShipmentResponseSchema,
  tmsTenantResponseSchema,
  tmsWebhookRegistrationSchema,
  type TmsMutationResponse,
  type TmsNdrItem,
  type TmsNdrListResponse,
  type TmsPincodeResponse,
  type TmsShipmentResponse,
} from "./schemas.js";

export interface TmsClientConfig {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  maxRetries?: number;
  rateLimiter: RateLimiterPort;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
}

export interface ReattemptRequestBody {
  date: string;
  slot: "morning" | "afternoon" | "evening";
  note: string;
}

export interface AddressUpdateRequestBody {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}

export interface RequestOptions {
  correlationId?: string;
  idempotencyKey?: string;
  isWrite?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class TmsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly rateLimiter: RateLimiterPort;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(config: TmsClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.maxRetries = config.maxRetries ?? 3;
    this.rateLimiter = config.rateLimiter;
    this.fetchFn = config.fetchFn ?? fetch;
    this.sleepFn = config.sleepFn ?? defaultSleep;
  }

  /**
   * Provisions a sandbox tenant key. Only invoke manually/once when TMS_API_KEY is unset.
   */
  async createSandboxTenant(name = "Dellivery NDR Rescue") {
    const res = await this.fetchFn(`${this.baseUrl}/v1/sandbox/tenants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      throw new TmsApiError(`Failed to create sandbox tenant (HTTP ${res.status})`, {
        kind: classifyHttpStatus(res.status),
        statusCode: res.status,
      });
    }
    const json = await res.json();
    return tmsTenantResponseSchema.parse(json);
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<{ data: T; status: number; attempts: number }> {
    if (!this.apiKey) {
      throw new TmsApiError("TMS_API_KEY is not configured", {
        kind: "CLIENT_4XX",
        statusCode: null,
        correlationId: options.correlationId,
      });
    }

    const url = `${this.baseUrl}${path}`;
    let lastError: TmsApiError | null = null;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt += 1) {
      const { waitedMs } = await this.rateLimiter.acquireSlot();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
      };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (options.correlationId) {
        headers["X-Correlation-Id"] = options.correlationId;
      }
      if (options.idempotencyKey) {
        headers["Idempotency-Key"] = options.idempotencyKey;
      }

      try {
        const res = await this.fetchFn(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (res.ok) {
          let raw: unknown;
          try {
            raw = await res.json();
          } catch {
            if (options.isWrite) {
              throw new TmsApiError(
                `Write succeeded with HTTP ${res.status} but response body was unreadable`,
                {
                  kind: "UNKNOWN_TIMEOUT",
                  statusCode: res.status,
                  correlationId: options.correlationId,
                },
              );
            }
            throw new TmsApiError(`Invalid JSON response from TMS (${path})`, {
              kind: "INVALID_RESPONSE",
              statusCode: res.status,
              correlationId: options.correlationId,
            });
          }

          const parsed = schema.safeParse(raw);
          if (!parsed.success) {
            throw new TmsApiError(
              `TMS response failed schema validation (${path}): ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
              {
                kind: "INVALID_RESPONSE",
                statusCode: res.status,
                correlationId: options.correlationId,
              },
            );
          }

          logger.debug("TMS request succeeded", {
            correlationId: options.correlationId,
            method,
            path,
            statusCode: res.status,
            attempt,
            rateLimitWaitMs: waitedMs,
          });
          return { data: parsed.data, status: res.status, attempts: attempt };
        }

        const kind = classifyHttpStatus(res.status);
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));

        lastError = new TmsApiError(`TMS ${method} ${path} returned HTTP ${res.status}`, {
          kind,
          statusCode: res.status,
          retryAfterMs,
          correlationId: options.correlationId,
        });

        if (kind === "RETRY_429") {
          const wait = retryAfterMs ?? computeJitteredBackoffMs(attempt, 2_000, 30_000);
          await this.rateLimiter.register429(wait);
          if (attempt <= this.maxRetries) {
            await this.rateLimiter.recordRetry();
            logger.warn("TMS rate limited (429); backing off", {
              correlationId: options.correlationId,
              path,
              attempt,
              waitMs: wait,
            });
            await this.sleepFn(wait);
            continue;
          }
          throw lastError;
        }

        if (kind === "RETRY_5XX" && attempt <= this.maxRetries) {
          const wait = computeJitteredBackoffMs(attempt);
          await this.rateLimiter.recordRetry();
          logger.warn("TMS transient 5xx; retrying", {
            correlationId: options.correlationId,
            path,
            statusCode: res.status,
            attempt,
            waitMs: wait,
            hasIdempotencyKey: Boolean(options.idempotencyKey),
          });
          await this.sleepFn(wait);
          continue;
        }

        // Non-retryable 4xx or exhausted retries
        throw lastError;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof TmsApiError) {
          throw err;
        }

        const isAbortOrNetwork =
          err instanceof Error &&
          (err.name === "AbortError" ||
            err.message.toLowerCase().includes("fetch failed") ||
            err.message.toLowerCase().includes("timeout") ||
            err.message.toLowerCase().includes("econnreset"));

        if (options.isWrite) {
          // CRITICAL: Never assume a timed-out or dropped write failed.
          throw new TmsApiError(
            `TMS write outcome UNKNOWN (${method} ${path}): ${err instanceof Error ? err.message : "connection error"}`,
            {
              kind: "UNKNOWN_TIMEOUT",
              statusCode: null,
              correlationId: options.correlationId,
            },
          );
        }

        if (isAbortOrNetwork && attempt <= this.maxRetries) {
          const wait = computeJitteredBackoffMs(attempt);
          await this.rateLimiter.recordRetry();
          await this.sleepFn(wait);
          continue;
        }

        throw new TmsApiError(
          `TMS connection error (${method} ${path}): ${err instanceof Error ? err.message : "unknown"}`,
          {
            kind: "UNKNOWN_TIMEOUT",
            statusCode: null,
            correlationId: options.correlationId,
          },
        );
      }
    }

    throw lastError ?? new TmsApiError("TMS request failed", { kind: "RETRY_5XX" });
  }

  async listNdrPage(
    status: "open" | "closed",
    page = 1,
    perPage = 50,
    options?: RequestOptions,
  ): Promise<TmsNdrListResponse> {
    const query = new URLSearchParams({
      status,
      page: String(page),
      per_page: String(perPage),
    });
    const res = await this.requestJson(
      "GET",
      `/v1/ndr?${query.toString()}`,
      tmsNdrListResponseSchema,
      undefined,
      options,
    );
    return res.data;
  }

  async getNdrByAwb(awb: string, options?: RequestOptions): Promise<TmsNdrListResponse> {
    const query = new URLSearchParams({ awb });
    const res = await this.requestJson(
      "GET",
      `/v1/ndr?${query.toString()}`,
      tmsNdrListResponseSchema,
      undefined,
      options,
    );
    return res.data;
  }

  async getShipment(awb: string, options?: RequestOptions): Promise<TmsShipmentResponse> {
    const res = await this.requestJson(
      "GET",
      `/v1/shipments/${encodeURIComponent(awb)}`,
      tmsShipmentResponseSchema,
      undefined,
      options,
    );
    return res.data;
  }

  async checkPincode(pincode: string, options?: RequestOptions): Promise<TmsPincodeResponse> {
    const res = await this.requestJson(
      "GET",
      `/v1/pincodes/${encodeURIComponent(pincode)}`,
      tmsPincodeResponseSchema,
      undefined,
      options,
    );
    return res.data;
  }

  async scheduleReattempt(
    awb: string,
    payload: ReattemptRequestBody,
    idempotencyKey: string,
    options?: RequestOptions,
  ): Promise<{ data: TmsMutationResponse; status: number; attempts: number }> {
    return this.requestJson(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      tmsMutationResponseSchema,
      payload,
      { ...options, idempotencyKey, isWrite: true },
    );
  }

  async updateAddress(
    awb: string,
    payload: AddressUpdateRequestBody,
    idempotencyKey: string,
    options?: RequestOptions,
  ): Promise<{ data: TmsMutationResponse; status: number; attempts: number }> {
    return this.requestJson(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      tmsMutationResponseSchema,
      payload,
      { ...options, idempotencyKey, isWrite: true },
    );
  }

  /**
   * Converts payment mode to prepaid. Never claims a payment link was generated
   * by a separate endpoint; surfaces `payment_link` only if TMS returns it.
   */
  async convertPaymentModeToPrepaid(
    awb: string,
    idempotencyKey: string,
    options?: RequestOptions,
  ): Promise<{ data: TmsMutationResponse; status: number; attempts: number }> {
    return this.requestJson(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      tmsMutationResponseSchema,
      { mode: "prepaid" },
      { ...options, idempotencyKey, isWrite: true },
    );
  }

  async confirmRto(
    awb: string,
    reason: string,
    idempotencyKey: string,
    options?: RequestOptions,
  ): Promise<{ data: TmsMutationResponse; status: number; attempts: number }> {
    return this.requestJson(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      tmsMutationResponseSchema,
      { reason },
      { ...options, idempotencyKey, isWrite: true },
    );
  }

  async optOutShipment(
    awb: string,
    idempotencyKey: string,
    options?: RequestOptions,
  ): Promise<{ data: TmsMutationResponse; status: number; attempts: number }> {
    return this.requestJson(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      tmsMutationResponseSchema,
      {},
      { ...options, idempotencyKey, isWrite: true },
    );
  }

  async registerWebhook(url: string, options?: RequestOptions) {
    const res = await this.requestJson(
      "POST",
      "/v1/webhooks",
      tmsWebhookRegistrationSchema,
      { url },
      options,
    );
    return res.data;
  }

  async createSandboxNdr(
    payload: { reason_code: string; language: string; customer_name: string },
    options?: RequestOptions,
  ): Promise<TmsNdrItem> {
    const res = await this.requestJson(
      "POST",
      "/v1/sandbox/ndr",
      tmsNdrItemSchema,
      payload,
      options,
    );
    return res.data;
  }
}
