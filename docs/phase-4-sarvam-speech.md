# Phase 4 — Sarvam Speech (`saaras:v4` & `bulbul:v4-flash`)

## Speech-to-Text (`saaras:v4`)
- **Endpoint:** `wss://api.sarvam.ai/speech-to-text-realtime/ws`
- **Auth:** `api-subscription-key: SARVAM_API_KEY`
- **Audio:** 8000 Hz (or 16000 Hz matching `start.media_format.sample_rate`), mono, 16-bit PCM base64.
- **Settings:** `language-code=auto`, `mode=codemix`, bounded reconnect backoff, connection timeout.
- **Safety:** Partial transcripts trigger barge-in ONLY; never mutate TMS or state. Silence yields `null` (never fabricated).

## Text-to-Speech (`bulbul:v4-flash`)
- **Endpoint:** `POST https://api.sarvam.ai/text-to-speech/stream`
- **Model:** Explicitly pinned to `bulbul:v4-flash` (never falls back to `bulbul:v3`).
- **Audio:** `speech_sample_rate: 8000`, `output_audio_codec: "linear16"`, WAV header stripped via `stripWavHeaderIfPresent()` before Exotel playback.
- **Language mapping:** `en-IN` (English), `hi-IN` (Hindi & Hinglish code-mixed), `ta-IN` (Tamil).
- **Documented speaker IDs:** `simran_en_customer` (EN), `ritu_hi_customer` (HI/Hinglish). **Tamil speaker ID is intentionally unpopulated (`VOICE_SPEAKER_TAMIL=`) until selected from the official Bulbul v4 Flash Voices catalogue** — no fake speaker ID was invented.

## Live Status
Live streaming audio calls via WSS require an active Exotel call / public WSS bridge and were **not** executed against real carriers in Phase 4. All STT/TTS framing, model-pinning, header-stripping, and error handling are unit-tested.
