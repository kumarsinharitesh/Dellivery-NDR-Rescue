# Phase 4 — Unified One-Reminder Policy

The client allows **exactly ONE reminder** per customer NDR conversation across **both** chat and voice channels.

## Channel Selection (`resolveReminderChannel`)
- `VOICE_FALLBACK_ENABLED=false` (or compliance gate blocked) → **CHAT** reminder (`CONVERSATION_REMINDER`).
- `VOICE_FALLBACK_ENABLED=true` AND brand enables voice AND compliance gate allows → **VOICE** reminder (`VOICE_REMINDER`) **instead of** chat — **never both**.

## Cross-Channel Idempotency Guarantees
1. Advisory transaction lock hashed from `reminder:single:<conversationId>`.
2. Unique `logical_reminder_key` on **both** `voice_calls` and `customer_contact_attempts`.
3. `conversation.reminder_count` incremented atomically to `1` before provider dispatch.
4. Any pending chat reminder job is immediately marked `CANCELLED` when a voice reminder claims the slot.
5. Unanswered or failed voice calls **consume** the single reminder and transition the conversation to `NEEDS_HUMAN` — no second reminder is ever sent.
6. `UNKNOWN_SUBMISSION` on provider timeout blocks automatic redial pending reconciliation / human review.
7. Pending reminders are cancelled on customer reply, `STOP`, human takeover, or conversation resolution.
8. `BrandConfig.reminderDelayMinutes` remains nullable — no client-unapproved interval is invented.
