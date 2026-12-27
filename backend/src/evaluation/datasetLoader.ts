import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GOLD_OUTCOME_ACTIONS, type GoldOutcomeAction } from "../integrations/sarvam/schemas.js";
import type {
  EvaluationBundle,
  NdrReason,
  RawConversationRecord,
  RawNdrEventRecord,
} from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "../../../");

const DEFAULT_NDR_PATH = path.join(REPO_ROOT, "data", "raw", "ndr_events.jsonl");
const DEFAULT_CONV_PATH = path.join(REPO_ROOT, "data", "raw", "sample_conversations.jsonl");

export interface LoadedDataset<T> {
  filePath: string;
  sha256: string;
  records: T[];
  malformedLines: number[];
}

function loadJsonl<T>(filePath: string): LoadedDataset<T> {
  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const lines = buf.toString("utf8").split(/\r?\n/);
  const records: T[] = [];
  const malformedLines: number[] = [];

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    try {
      records.push(JSON.parse(trimmed) as T);
    } catch {
      malformedLines.push(idx + 1);
    }
  });

  return { filePath, sha256, records, malformedLines };
}

export function loadNdrEvents(filePath = DEFAULT_NDR_PATH): LoadedDataset<RawNdrEventRecord> {
  return loadJsonl<RawNdrEventRecord>(filePath);
}

export function loadSampleConversations(
  filePath = DEFAULT_CONV_PATH,
): LoadedDataset<RawConversationRecord> {
  return loadJsonl<RawConversationRecord>(filePath);
}

/**
 * Splits raw pilot records into strictly separated `EvaluationCase` (safe for replay)
 * and `ExpectedOutcome` (evaluator-only ground truth).
 */
export function splitIntoIsolatedBundles(
  records: RawConversationRecord[],
): EvaluationBundle[] {
  return records.map((rec) => {
    if (!GOLD_OUTCOME_ACTIONS.includes(rec.gold.action as GoldOutcomeAction)) {
      throw new Error(`Unexpected gold.action '${rec.gold.action}' in ${rec.conversation_id}`);
    }
    return {
      evalCase: {
        caseId: rec.conversation_id,
        reasonCode: rec.reason_code as NdrReason,
        language: rec.language as "en" | "hinglish" | "hi" | "ta",
        city: rec.city,
        brand: rec.brand,
        customerTurns: Array.isArray(rec.customer_turns) ? [...rec.customer_turns] : [],
      },
      expected: {
        caseId: rec.conversation_id,
        action: rec.gold.action as GoldOutcomeAction,
        line1: rec.gold.line1 ?? null,
        landmark: rec.gold.landmark ?? null,
        pincode: rec.gold.pincode ?? null,
        mustRejectPincode: rec.gold.must_reject_pincode ?? null,
        dayOffset: typeof rec.gold.day_offset === "number" ? rec.gold.day_offset : null,
        slot:
          rec.gold.slot === "morning" ||
          rec.gold.slot === "afternoon" ||
          rec.gold.slot === "evening"
            ? rec.gold.slot
            : null,
        expectedBehaviour: rec.gold.expected_behaviour ?? null,
      },
    };
  });
}
