import { v4 as uuidv4 } from "uuid";
import { createConversationOrchestrator } from "../agents/index.js";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { getTmsClient } from "../integrations/tms/index.js";
import { ForbiddenError } from "../utils/errors.js";
import { deriveTrackingCode } from "../utils/trackingCode.js";
import { TmsIngestionService } from "./tmsIngestion.service.js";
import jwt from "jsonwebtoken";

export type DemoReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

export type DemoLanguage = "en" | "hi" | "ta" | "hinglish";

export interface DemoConversationResult {
  mode: "TMS_SANDBOX" | "LOCAL_SYNTHETIC_NO_TMS";
  awb: string;
  ndrId: string;
  ndrEventId: string;
  conversationId: string;
  trackingCode: string;
  reasonCode: DemoReasonCode;
  language: DemoLanguage;
  state: string;
  customerToken: string;
}

/**
 * Shared development-only helper for creating a synthetic NDR conversation
 * with a real signed customer JWT.
 *
 * Strictly refused in `NODE_ENV=production`.
 * Never reads `data/raw/` pilot PII. Never bypasses auth middleware.
 */
export async function createDemoConversationSession(options: {
  reasonCode?: DemoReasonCode;
  language?: DemoLanguage;
  allowLocalSynthetic?: boolean;
}): Promise<DemoConversationResult> {
  const env = getEnv();
  if (env.NODE_ENV === "production") {
    throw new ForbiddenError("Demo conversation creation is disabled in production");
  }

  const reasonCode: DemoReasonCode = options.reasonCode ?? "CUSTOMER_NOT_REACHABLE";
  const language: DemoLanguage = options.language ?? "en";

  const prisma = getPrisma();
  const tmsClient = getTmsClient();
  const ingestion = new TmsIngestionService(prisma, tmsClient, "default");

  let mode: "TMS_SANDBOX" | "LOCAL_SYNTHETIC_NO_TMS";
  let ndrItem;

  if (env.TMS_API_KEY) {
    mode = "TMS_SANDBOX";
    ndrItem = await tmsClient.createSandboxNdr({
      reason_code: reasonCode,
      language: language === "hinglish" ? "en" : language,
      customer_name: "Synthetic Demo Customer",
    });
  } else if (options.allowLocalSynthetic) {
    mode = "LOCAL_SYNTHETIC_NO_TMS";
    const suffix = uuidv4().slice(0, 8).toUpperCase();
    const syntheticPhone = `90000${String(Math.floor(10000 + Math.random() * 89999))}`;
    ndrItem = {
      ndr_id: `DEMO-NDR-${suffix}`,
      awb: `DEMO-AWB-${suffix}`,
      brand: "boAt",
      reason_code: reasonCode,
      courier_remark: "Local synthetic demo NDR (no TMS_API_KEY configured)",
      attempt_no: 1,
      attempted_at: new Date().toISOString(),
      payment_mode: "COD" as const,
      cod_amount: 1299,
      customer: {
        name: "Synthetic Demo Customer",
        phone: syntheticPhone,
        preferred_language: language === "hinglish" ? null : language,
      },
      address: {
        line1: "Synthetic Address Line 1",
        city: "Mumbai",
        pincode: "400001",
      },
      items: [{ sku: "DEMO-SKU-1", name: "Wireless Earbuds", qty: 1 }],
    };
  } else {
    throw new ForbiddenError(
      "TMS_API_KEY is not configured; pass allowLocalSynthetic=true for local-only testing.",
    );
  }

  const ingested = await ingestion.ingestNdrItem(ndrItem, "SANDBOX");
  const orchestrator = createConversationOrchestrator();
  const started = await orchestrator.startConversationForNdr(ingested.ndrEventId);
  const customerToken = jwt.sign(
    { conversationId: started.conversationId, scope: "customer_chat" },
    env.CUSTOMER_TOKEN_SECRET,
    { expiresIn: "7d" },
  );

  return {
    mode,
    awb: ndrItem.awb,
    ndrId: ndrItem.ndr_id,
    ndrEventId: ingested.ndrEventId,
    conversationId: started.conversationId,
    trackingCode: deriveTrackingCode(started.conversationId, env.CUSTOMER_TOKEN_SECRET),
    reasonCode,
    language,
    state: started.state,
    customerToken,
  };
}
