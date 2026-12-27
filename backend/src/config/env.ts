import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Resolves to <project-root>/.env from both backend/src/config and backend/dist/config
export const rootEnvPath = path.resolve(__dirname, "../../../.env");

dotenv.config({ path: rootEnvPath });

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection string"),
  APP_ENCRYPTION_KEY: z
    .string()
    .min(32, "APP_ENCRYPTION_KEY must be at least 32 characters (use 32-byte random hex/base64)"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  CUSTOMER_TOKEN_SECRET: z
    .string()
    .min(32, "CUSTOMER_TOKEN_SECRET must be at least 32 characters"),
  PHONE_HASH_PEPPER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(16, "PHONE_HASH_PEPPER must be at least 16 characters").optional(),
  ),

  TMS_BASE_URL: z.string().url().default("https://d2fx6o52qv8n2b.cloudfront.net"),
  TMS_API_KEY: z.string().optional().default(""),
  TMS_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(29).default(24),
  TMS_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(10000),
  TMS_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  TMS_WEBHOOK_PUBLIC_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  TMS_WEBHOOK_TOKEN: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(16).optional(),
  ),

  SARVAM_API_KEY: z.string().optional().default(""),
  SARVAM_BASE_URL: z.string().url().default("https://api.sarvam.ai"),
  SARVAM_MODEL: z
    .string()
    .default("sarvam-105b")
    .refine((value) => value === "sarvam-105b", {
      message: "SARVAM_MODEL must be exclusively 'sarvam-105b'",
    }),
  SARVAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(20000),
  SARVAM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  SARVAM_INPUT_COST_PER_MTOK_INR: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().nonnegative().optional(),
  ),
  SARVAM_OUTPUT_COST_PER_MTOK_INR: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().nonnegative().optional(),
  ),

  ENABLE_EVAL_ENDPOINTS: booleanString,

  VOICE_PROVIDER: z.enum(["mock", "exotel"]).default("mock"),
  VOICE_PROVIDER_API_KEY: z.string().optional().default(""),
  VOICE_FROM_NUMBER: z.string().optional().default(""),
  VOICE_FALLBACK_ENABLED: booleanString,

  EXOTEL_BASE_URL: z.string().url().default("https://api.in.exotel.com"),
  EXOTEL_ACCOUNT_SID: z.string().optional().default(""),
  EXOTEL_API_KEY: z.string().optional().default(""),
  EXOTEL_API_TOKEN: z.string().optional().default(""),
  EXOTEL_CALLER_ID: z.string().optional().default(""),

  VOICE_STREAM_PUBLIC_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  VOICE_CALLBACK_PUBLIC_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  VOICE_CALLBACK_TOKEN_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(16).optional(),
  ),

  SARVAM_STT_MODEL: z
    .string()
    .default("saaras:v4")
    .refine((value) => value === "saaras:v4", {
      message: "SARVAM_STT_MODEL must be 'saaras:v4'",
    }),
  SARVAM_TTS_MODEL: z
    .string()
    .default("bulbul:v4-flash")
    .refine((value) => value === "bulbul:v4-flash", {
      message: "SARVAM_TTS_MODEL must be 'bulbul:v4-flash'",
    }),
  VOICE_STT_SAMPLE_RATE: z.coerce.number().int().refine((v) => v === 8000 || v === 16000).default(8000),
  VOICE_TTS_SAMPLE_RATE: z.coerce.number().int().refine((v) => v === 8000 || v === 16000).default(8000),
  VOICE_SPEAKER_ENGLISH: z.string().default("simran_en_customer"),
  VOICE_SPEAKER_HINDI: z.string().default("ritu_hi_customer"),
  VOICE_SPEAKER_TAMIL: z.string().optional().default(""),

  VOICE_LEGAL_ENTITY_VERIFIED: booleanString,
  VOICE_PROVIDER_APPROVED: booleanString,
  VOICE_CALLER_ID_1601_VERIFIED: booleanString,
  VOICE_ALLOWED_START: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^\d{2}:\d{2}$/).optional(),
  ),
  VOICE_ALLOWED_END: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^\d{2}:\d{2}$/).optional(),
  ),
  VOICE_TIMEZONE: z.string().default("Asia/Kolkata"),
  VOICE_RECORDING_ENABLED: booleanString,
  VOICE_MAX_DURATION_SECONDS: z.coerce.number().int().min(30).max(600).default(180),

  // Optional serverless controls (Vercel Cron auth + bounded inline durable-job drain)
  CRON_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(16, "CRON_SECRET must be at least 16 characters").optional(),
  ),
  SERVERLESS_INLINE_DRAIN: booleanString,
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

export function getEnv(): EnvConfig {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
