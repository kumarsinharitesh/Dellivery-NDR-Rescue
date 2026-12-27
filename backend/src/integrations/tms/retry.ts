export type TmsErrorKind =
  | "RETRY_429"
  | "RETRY_5XX"
  | "CLIENT_4XX"
  | "UNKNOWN_TIMEOUT"
  | "INVALID_RESPONSE";

/**
 * Parses HTTP Retry-After header supporting both delta-seconds and HTTP-date formats.
 * Returns delay in milliseconds, bounded to [0, maxMs].
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs = Date.now(),
  maxMs = 120_000,
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(maxMs, Math.round(seconds * 1000));
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isNaN(parsedDate)) return null;
  return Math.min(maxMs, Math.max(0, parsedDate - nowMs));
}

export function classifyHttpStatus(status: number): TmsErrorKind {
  if (status === 429) return "RETRY_429";
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return "RETRY_5XX";
  }
  return "CLIENT_4XX";
}

export function computeJitteredBackoffMs(
  attempt: number,
  baseMs = 500,
  capMs = 15_000,
  randomFn: () => number = Math.random,
): number {
  const exp = Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  const jitter = Math.floor(randomFn() * Math.max(100, exp * 0.3));
  return Math.min(capMs, Math.round(exp + jitter));
}

export class TmsApiError extends Error {
  public readonly kind: TmsErrorKind;
  public readonly statusCode: number | null;
  public readonly retryAfterMs: number | null;
  public readonly correlationId?: string;

  constructor(
    message: string,
    options: {
      kind: TmsErrorKind;
      statusCode?: number | null;
      retryAfterMs?: number | null;
      correlationId?: string;
    },
  ) {
    super(message);
    this.name = "TmsApiError";
    this.kind = options.kind;
    this.statusCode = options.statusCode ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.correlationId = options.correlationId;
  }
}
