# Phase 4 — Voice AI Architecture

```text
Customer Phone (+91)
        │
        ▼
Exotel AgentStream (Primary Indian Telephony; Record=false)
        │  Bidirectional WSS (8000 Hz mono linear16 PCM, 20ms frames)
        ▼
ExotelStreamBridge (barge-in `clear`, `mark`, sample_rate from `start`)
        │
        ▼
Sarvam Saaras v4 Realtime STT (final transcripts ONLY → orchestrator)
        │
        ▼
VoiceConversationAdapter (spoken STOP, takeover halt, retry prompt)
        │
        ▼
Phase 3 ConversationOrchestrator (Sarvam 105B ONLY — shared state/DB)
        │
        ▼
Phase 2 TmsWriteService / OptOutService / Pincode Check (idempotent)
        │
        ▼
Sarvam Bulbul v4 Flash TTS (linear16 8kHz, WAV header stripped)
        │
        ▼
ExotelStreamBridge Playback (320B PCM frames + barge-in safe cancel)
```

## Key Components

- `backend/src/integrations/voice/provider.ts` — provider-neutral `VoiceProvider` contract.
- `backend/src/integrations/voice/exotel.provider.ts` — Exotel Connect Voice AI adapter.
- `backend/src/integrations/voice/mock.provider.ts` — default safe mock provider.
- `backend/src/integrations/voice/compliance.ts` — explicit TRAI 1601-series compliance gate.
- `backend/src/integrations/voice/exotelStream/bridge.ts` — bidirectional WSS audio bridge.
- `backend/src/integrations/sarvam/speech/stt.client.ts` — `saaras:v4` WebSocket client.
- `backend/src/integrations/sarvam/speech/tts.client.ts` — `bulbul:v4-flash` streaming client.
- `backend/src/agents/voiceSafety.ts` — spoken `STOP`, privacy-safe greeting, TTS codes/speakers.
- `backend/src/agents/voiceOrchestrator.service.ts` — reuses Phase 3 `ConversationOrchestrator`.
- `backend/src/services/voiceCall.service.ts` — atomic one-reminder dispatch, `UNKNOWN_SUBMISSION` guard, idempotent webhook processing, honest analytics.

## Phase 3 Bug Fixes Included

- Deterministic Unicode script guard (`resolveAuthoritativeLanguage`) overrides Devanagari/Tamil drift from Sarvam 105B.
- Deterministic IST relative-date resolver + hard historical-date rejection (`sanitizeModelProposedDate`, `getQuickReplyDatesIst`) blocks hallucinated past dates (`2023-12-25`, `2020-01-01`, `2024-01-01`) and Sundays.
