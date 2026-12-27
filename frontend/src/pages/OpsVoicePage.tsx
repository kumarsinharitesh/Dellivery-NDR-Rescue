import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, PhoneOff, ShieldCheck } from "lucide-react";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { apiClient } from "../services/api";
import type { VoiceAnalytics, VoiceCallRow, VoiceCompliance } from "../types/api";
import { Badge, Card, ErrorState } from "../components/ui/Surface";

export function OpsVoicePage() {
  const { token } = useOpsAuth();
  const [calls, setCalls] = useState<VoiceCallRow[]>([]);
  const [compliance, setCompliance] = useState<VoiceCompliance | null>(null);
  const [analytics, setAnalytics] = useState<VoiceAnalytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!token) return;
    try {
      const [cRes, compRes, aRes] = await Promise.all([
        apiClient.listVoiceCalls(token),
        apiClient.getVoiceCompliance(token),
        apiClient.getVoiceAnalytics(token),
      ]);
      setCalls(cRes.items);
      setCompliance(compRes);
      setAnalytics(aRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load voice monitoring data");
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const liveAllowed = Boolean(compliance?.compliance.allowed);

  return (
    <OpsLayout onLiveEvent={() => void loadData()}>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">Voice Call Monitoring</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Exotel AgentStream, Sarvam Saaras v4 / Bulbul v4 Flash status, and TRAI 1601 compliance
            gate. Connected calls do not count as rescued shipments.
          </p>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadData()} />}

        {/* Compliance Gate Card — NEVER green while allowed=false */}
        {compliance && (
          <Card
            className={`space-y-3 ${
              liveAllowed
                ? "border-jade/40 bg-jade-soft"
                : "border-marigold/60 bg-marigold-soft"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                {liveAllowed ? (
                  <ShieldCheck className="h-4 w-4 text-jade" />
                ) : (
                  <PhoneOff className="h-4 w-4 text-marigold-dark" />
                )}
                {liveAllowed
                  ? "Live Exotel Calling Permitted"
                  : "Mock Mode Active · Live Calling Disabled"}
              </div>
              <Badge tone={liveAllowed ? "jade" : "marigold"}>
                Provider: {compliance.provider.toUpperCase()}
              </Badge>
            </div>

            <div className="grid gap-2 text-xs text-ink-soft sm:grid-cols-2 lg:grid-cols-3">
              <div>STT Model: <strong className="font-mono text-ink">{compliance.sttModel}</strong></div>
              <div>TTS Model: <strong className="font-mono text-ink">{compliance.ttsModel}</strong></div>
              <div>
                Call Recording:{" "}
                <strong className="text-ink">
                  {compliance.recordingEnabled ? "Enabled" : "Disabled (Default)"}
                </strong>
              </div>
            </div>

            {!liveAllowed && compliance.compliance.reasons.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {compliance.compliance.reasons.map((r) => (
                  <Badge key={r} tone="terracotta">
                    <AlertTriangle className="h-3 w-3" />
                    {r.replace(/_/g, " ")}
                  </Badge>
                ))}
              </div>
            )}
          </Card>
        )}

        {analytics && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Calls Initiated</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{analytics.callsInitiated}</p>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Answered</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-jade-dark">{analytics.callsAnswered}</p>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Failed</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-terracotta-dark">{analytics.callsFailed}</p>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Voice Cost</p>
              <p className="mt-1 text-lg font-bold text-ink">
                {analytics.costAvailable && analytics.totalCostPaise !== null
                  ? `₹${(analytics.totalCostPaise / 100).toFixed(2)}`
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 text-[10px] text-ink-muted">
                {analytics.costAvailable ? "Provider-reported" : "Awaiting carrier pricing"}
              </p>
            </Card>
          </div>
        )}

        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-border-warm bg-ivory-sunken/70 text-[11px] uppercase tracking-wide text-ink-soft">
                <tr>
                  <th className="px-4 py-3">AWB</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Submit Status</th>
                  <th className="px-4 py-3">Call Status</th>
                  <th className="px-4 py-3">Language</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Failure Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-warm">
                {calls.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-ink-muted">
                      No voice reminder calls recorded yet.
                    </td>
                  </tr>
                ) : (
                  calls.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-mono">{c.shipment?.awb ?? "—"}</td>
                      <td className="px-4 py-3 uppercase">{c.provider}</td>
                      <td className="px-4 py-3">
                        <Badge tone={c.providerSubmitStatus === "UNKNOWN_SUBMISSION" ? "marigold" : "neutral"}>
                          {c.providerSubmitStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            c.status === "COMPLETED"
                              ? "jade"
                              : c.status === "FAILED" || c.status === "OPTED_OUT"
                                ? "terracotta"
                                : "neutral"
                          }
                        >
                          {c.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">{c.languageCode ?? "—"}</td>
                      <td className="px-4 py-3 tabular-nums">
                        {c.durationSec !== null ? `${c.durationSec}s` : "—"}
                      </td>
                      <td className="px-4 py-3 text-ink-muted">{c.failureReason ?? "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </OpsLayout>
  );
}
