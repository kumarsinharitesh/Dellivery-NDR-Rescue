# Phase 5 — API Contracts

## Customer Session Endpoints (`/api/v1/conversations/session/*`)
*Auth: `Authorization: Bearer <customerToken>` | Headers: `Cache-Control: no-store`, `Referrer-Policy: no-referrer`*
- `GET /status` → `{ state, language, script, humanAssisted, proposedAction, outcome, availableDatesIst, allowedSlots, order }`
- `GET /messages` → `{ items: [{ id, direction, senderType, bodyRedacted, language, createdAt }] }`
- `POST /messages` → `{ message, externalMsgId? }` → `{ state, duplicate, pausedForHuman, reply, language, outcome }`
- `POST /address` → `{ line1, landmark, city, pincode }` → `200 { accepted: true, state, pincodeVerified }` or `422 { accepted: false, reason, message }`
- `POST /confirm` → `{ confirmed: true }` → `{ state, reply, outcome, language }`
- `PATCH /language` → `{ language }` → `{ language, script }`

## Operations Endpoints (`/api/v1/ops/*`)
*Auth: `Authorization: Bearer <opsJwt>` (or `?access_token=<opsJwt>` on `GET /stream` for EventSource)*
- `POST /auth/login` *(public)* → `{ email, name?, role, passcode? }` → `{ token, user }`
- `GET /auth/me` → `{ user }`
- `GET /overview?from=&to=&brand=` → 12 real PostgreSQL KPIs
- `GET /stream` → SSE (`connected`, `conversation.*`, `takeover.*`)
- `GET /handover` → `{ items, activeTakeovers, unknownWrites }`
- `POST /conversations/:id/takeover` (`ops_agent|ops_lead|admin`)
- `POST /conversations/:id/messages` (`ops_agent|ops_lead|admin`)
- `POST /conversations/:id/notes` (`ops_agent|ops_lead|admin`)
- `POST /conversations/:id/release` (`ops_agent|ops_lead|admin`) → `{ action: RESUME_AI | RESOLVE | CLOSE }`
- `GET /brands` → `{ items }`
- `PATCH /brands/:id` (`ops_lead|admin`) → Zod-validated `BrandConfig` update
- `GET /tms/metrics`, `GET /tms/writes`, `GET /tms/pincode/:pincode`, `POST /tms/sync`, `POST /tms/reconcile`
- `GET /agent/metrics`

## Reused Resource Endpoints
- `GET /api/v1/ndr?page=&limit=&search=&reasonCode=&state=&brand=&language=&paymentMode=&controlMode=&from=&to=`
- `GET /api/v1/ndr/:id` (includes shipment timeline, TMS writes, voice calls, conversation messages, takeovers)
- `GET /api/v1/conversations`, `GET /api/v1/conversations/:id`
- `GET /api/v1/analytics/summary?from=&to=&brand=`
- `GET /api/v1/voice/calls`, `GET /api/v1/voice/compliance`, `GET /api/v1/voice/analytics`
