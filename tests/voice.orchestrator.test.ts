import { describe, expect, it, vi } from "vitest";
import { VoiceConversationAdapter } from "../backend/src/agents/voiceOrchestrator.service.js";
import type { ConversationOrchestrator } from "../backend/src/agents/conversationOrchestrator.service.js";

describe("Voice Conversation Orchestrator Adapter", () => {
  it("never triggers reasoning or TMS writes on partial transcripts", async () => {
    const fakeOrch = { handleCustomerMessage: vi.fn() } as unknown as ConversationOrchestrator;
    const adapter = new VoiceConversationAdapter({} as never, fakeOrch);

    const out = await adapter.handleTranscriptEvent({
      voiceCallId: "vc-1",
      conversationId: "conv-1",
      event: { type: "partial", text: "yes deliv", languageCode: "en-IN" },
      fallbackLanguage: "english",
    });

    expect(out.bargeInOnly).toBe(true);
    expect(out.shouldSpeak).toBe(false);
    expect(fakeOrch.handleCustomerMessage).not.toHaveBeenCalled();
  });

  it("escalates cleanly on repeated speech recognition failure and halts on human takeover", async () => {
    const fakePrisma = {
      conversation: {
        findUnique: vi.fn().mockResolvedValue({ controlMode: "HUMAN" }),
        update: vi.fn(),
      },
      ndrEvent: { update: vi.fn() },
      timelineEvent: { upsert: vi.fn() },
    };
    const fakeOrch = { handleCustomerMessage: vi.fn() } as unknown as ConversationOrchestrator;
    const adapter = new VoiceConversationAdapter(fakePrisma as never, fakeOrch);

    // Human takeover stops AI immediately
    const takeoverOut = await adapter.handleTranscriptEvent({
      voiceCallId: "vc-1",
      conversationId: "conv-1",
      event: { type: "final", text: "tomorrow morning", languageCode: "en-IN" },
      fallbackLanguage: "english",
    });
    expect(takeoverOut.shouldSpeak).toBe(false);
    expect(takeoverOut.shouldHangUp).toBe(true);
    expect(fakeOrch.handleCustomerMessage).not.toHaveBeenCalled();

    // First recognition failure prompts retry, second escalates to NEEDS_HUMAN
    const firstRetry = await adapter.handleRecognitionFailure("vc-2", "conv-2", "english");
    expect(firstRetry.shouldHangUp).toBe(false);
    expect(firstRetry.escalatedToHuman).toBe(false);

    fakePrisma.conversation.findUnique.mockResolvedValue({
      id: "conv-2",
      ndrEventId: "ndr-2",
      ndrEvent: { shipmentId: "sh-2" },
    });
    const escalated = await adapter.handleRecognitionFailure("vc-2", "conv-2", "english");
    expect(escalated.escalatedToHuman).toBe(true);
    expect(escalated.shouldHangUp).toBe(true);
  });

  it("routes spoken STOP directly as STOP to the orchestrator and hangs up", async () => {
    const fakePrisma = {
      conversation: { findUnique: vi.fn().mockResolvedValue({ controlMode: "AI" }) },
    };
    const handleCustomerMessage = vi.fn().mockResolvedValue({
      state: "OPTED_OUT",
      replyText: "Opted out.",
    });
    const adapter = new VoiceConversationAdapter(
      fakePrisma as never,
      { handleCustomerMessage } as unknown as ConversationOrchestrator,
    );

    const out = await adapter.handleTranscriptEvent({
      voiceCallId: "vc-3",
      conversationId: "conv-3",
      event: { type: "final", text: "Stop calling me please", languageCode: "en-IN" },
      fallbackLanguage: "english",
    });

    expect(handleCustomerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ messageText: "STOP" }),
    );
    expect(out.shouldHangUp).toBe(true);
  });
});
