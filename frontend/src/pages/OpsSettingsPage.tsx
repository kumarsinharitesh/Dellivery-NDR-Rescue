import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { useHealth } from "../hooks/useHealth";
import { useToast } from "../context/ToastContext";
import { apiClient } from "../services/api";
import { Button } from "../components/ui/Button";
import { Badge, Card } from "../components/ui/Surface";

export function OpsSettingsPage() {
  const { token, user } = useOpsAuth();
  const { health, refresh } = useHealth();
  const { pushToast } = useToast();
  const [tmsMetrics, setTmsMetrics] = useState<Record<string, unknown> | null>(null);
  const [agentMetrics, setAgentMetrics] = useState<Record<string, unknown> | null>(null);
  const canOperate = user?.role === "admin" || user?.role === "ops_lead";

  const loadMetrics = useCallback(async () => {
    if (!token) return;
    try {
      const [tRes, aRes] = await Promise.all([
        apiClient.getTmsMetrics(token),
        apiClient.getAgentMetrics(token),
      ]);
      setTmsMetrics(tRes.data);
      setAgentMetrics(aRes.data);
    } catch {
      // show available status
    }
  }, [token]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  return (
    <OpsLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">Operational Settings</h1>
            <p className="mt-1 text-sm text-ink-muted">
              System connectivity, shared rate-limiter metrics, and TMS sync controls.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void refresh();
              void loadMetrics();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Backend &amp; PostgreSQL</h2>
              <Badge tone={health?.database.connected ? "jade" : "terracotta"}>
                {health?.database.connected ? "Connected" : "Degraded"}
              </Badge>
            </div>
            <p className="text-xs text-ink-muted">
              Service: {health?.service ?? "—"} · Latency: {health?.database.latencyMs ?? "—"} ms
            </p>
            {canOperate && token && (
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void apiClient
                      .triggerTmsSync(token, "open")
                      .then(() => pushToast({ title: "Queued open NDR poll", tone: "success" }))
                      .catch((e: Error) =>
                        pushToast({ title: "Sync failed", description: e.message, tone: "error" }),
                      )
                  }
                >
                  Trigger Open NDR Poll
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void apiClient
                      .triggerTmsReconcile(token)
                      .then((r) =>
                        pushToast({
                          title: `Queued ${r.queued} reconciliation jobs`,
                          tone: "success",
                        }),
                      )
                      .catch((e: Error) =>
                        pushToast({
                          title: "Reconcile failed",
                          description: e.message,
                          tone: "error",
                        }),
                      )
                  }
                >
                  Reconcile UNKNOWN Writes
                </Button>
              </div>
            )}
          </Card>

          <Card className="space-y-2">
            <h2 className="text-sm font-semibold text-ink">Known Pilot Limitations</h2>
            <ul className="list-disc space-y-1 pl-4 text-xs text-ink-soft">
              <li>Live Exotel calling disabled pending TRAI 1601 compliance &amp; public WSS URL.</li>
              <li>Tamil Bulbul v4 Flash speaker ID pending selection from official catalogue.</li>
              <li>Inbound public HTTPS TMS webhook push unverified on localhost.</li>
              <li>Provider INR pricing rates unset — cost metrics display &ldquo;Unavailable&rdquo;.</li>
            </ul>
          </Card>

          <Card className="space-y-2">
            <h2 className="text-sm font-semibold text-ink">TMS Rate Limiter Snapshot</h2>
            <pre className="overflow-x-auto rounded-control bg-ivory p-3 font-mono text-[11px] text-ink-soft">
              {JSON.stringify(tmsMetrics?.rateLimiter ?? {}, null, 2)}
            </pre>
          </Card>

          <Card className="space-y-2">
            <h2 className="text-sm font-semibold text-ink">Sarvam 105B Observability</h2>
            <pre className="overflow-x-auto rounded-control bg-ivory p-3 font-mono text-[11px] text-ink-soft">
              {JSON.stringify(agentMetrics ?? {}, null, 2)}
            </pre>
          </Card>
        </div>
      </div>
    </OpsLayout>
  );
}
