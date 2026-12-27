# Phase 7 Monitoring & Observability

All logs emit structured JSON with recursive PII/secret redaction (`backend/src/utils/redact.ts`) and `X-Correlation-Id`. Query parameters (including SSE `access_token`) are stripped from request logs.

## Signals to Monitor
| Domain | Metrics / Log Events | Alert Threshold (Recommended) |
|--------|----------------------|-------------------------------|
| **API** | `HTTP request completed` (`statusCode`, `durationMs`), `GET /health` | 5xx rate > 2% over 5m; `/health` != 200 for 2 checks |
| **Database** | Render Postgres CPU, connections, latency, disk | Connections > 80%; disk > 75% |
| **Worker** | `background_jobs` counts by `status`, expired leases (`Recovered expired job leases`), queue lag | Any `DEAD`/`FAILED` jobs > 5; oldest `PENDING` job > 5m |
| **TMS Integration** | `tms_rate_limit_buckets` (`total_requests`, `total_429s`, `total_retries`, `total_wait_ms`), `UNKNOWN`/`RECONCILING` `tms_write_intents` | `UNKNOWN` write > 15m; 429 burst > 5/min |
| **Sarvam 105B** | `Sarvam 105B turn completed` (`latencyMs`, `attempt`, `reportedUsageTotal`), `model_usage` success/failure | Failure rate > 5%; p95 latency > 5s |
| **Voice** | `voice_calls` status, `UNKNOWN_SUBMISSION` count, compliance gate status | Any `UNKNOWN_SUBMISSION` (route to human, never redial) |
| **Security** | 401/403 counts on `/api/v1/ops/*`, `/api/eval/*` request volume, PII leak audit checks | Spike in 401/403 > 20/min |

## Quick Operational SQL Checks
```sql
SELECT status, COUNT(*) FROM background_jobs GROUP BY status;
SELECT status, COUNT(*) FROM tms_write_intents WHERE status IN ('UNKNOWN','RECONCILING','FAILED') GROUP BY status;
SELECT api_key_hash, total_requests, total_429s, total_retries FROM tms_rate_limit_buckets;
SELECT model, COUNT(*), ROUND(AVG(latency_ms)) AS avg_ms, SUM(input_tokens) AS in_tok, SUM(output_tokens) AS out_tok FROM model_usage GROUP BY model;
```
