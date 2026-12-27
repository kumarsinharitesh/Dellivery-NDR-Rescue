import { getEnv } from "../config/env.js";
import { disconnectPrisma } from "../config/prisma.js";
import {
  createDemoConversationSession,
  type DemoLanguage,
  type DemoReasonCode,
} from "../services/demoConversation.service.js";

const VALID_REASONS = new Set<DemoReasonCode>([
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_REFUSED",
  "COD_NOT_READY",
]);
const VALID_LANGS = new Set<DemoLanguage>(["en", "hi", "ta", "hinglish"]);

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

async function main(): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === "production") {
    console.error("Refusing to create demo conversations in NODE_ENV=production.");
    process.exit(1);
  }

  const reasonArg = (getArg("--reason") ?? "CUSTOMER_NOT_REACHABLE").toUpperCase() as DemoReasonCode;
  const langArg = (getArg("--language") ?? "en").toLowerCase() as DemoLanguage;
  const allowLocalSynthetic = process.argv.includes("--local-synthetic");

  if (!VALID_REASONS.has(reasonArg)) {
    console.error(`Invalid --reason '${reasonArg}'. Allowed: ${[...VALID_REASONS].join(", ")}`);
    process.exit(1);
  }
  if (!VALID_LANGS.has(langArg)) {
    console.error(`Invalid --language '${langArg}'. Allowed: ${[...VALID_LANGS].join(", ")}`);
    process.exit(1);
  }

  try {
    const res = await createDemoConversationSession({
      reasonCode: reasonArg,
      language: langArg,
      allowLocalSynthetic,
    });
    const origin =
      env.CORS_ORIGIN.split(",")
        .map((o) => o.trim())
        .find(Boolean) ?? "http://localhost:5173";
    const chatUrl = `${origin.replace(/\/+$/, "")}/chat/${res.customerToken}`;

    console.log(
      JSON.stringify(
        {
          mode: res.mode,
          awb: res.awb,
          ndrId: res.ndrId,
          ndrEventId: res.ndrEventId,
          conversationId: res.conversationId,
          reasonCode: res.reasonCode,
          language: res.language,
          state: res.state,
          url: chatUrl,
          note:
            res.mode === "LOCAL_SYNTHETIC_NO_TMS"
              ? "Local synthetic NDR only (TMS_API_KEY unset). Remote TMS writes will fail until TMS_API_KEY is configured."
              : "Backed by real TMS sandbox NDR.",
        },
        null,
        2,
      ),
    );
  } finally {
    await disconnectPrisma();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
