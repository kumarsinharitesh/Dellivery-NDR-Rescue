import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { apiClient } from "../services/api";
import type { AnalyticsSummary, OpsOverview } from "../types/api";
import { Button } from "../components/ui/Button";
import { Select } from "../components/ui/FormControls";
import { Badge, Card, ErrorState, Skeleton } from "../components/ui/Surface";

const REASON_SHORT_LABELS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Not Reachable",
  ADDRESS_ISSUE: "Address Issue",
  FUTURE_DELIVERY_REQUESTED: "Future Date",
  CUSTOMER_REFUSED: "Refused",
  COD_NOT_READY: "COD Not Ready",
};

function KpiCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "default" | "jade" | "marigold" | "terracotta";
}) {
  const accent =
    tone === "jade"
      ? "text-jade-dark"
      : tone === "marigold"
        ? "text-marigold-dark"
        : tone === "terracotta"
          ? "text-terracotta-dark"
          : "text-ink";
  return (
    <Card className="p-4" >
      <div className="flex items-start justify-between gap-2" title={hint}>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      </div>
      <p className={`mt-2 text-2xl font-bold tabular-nums tracking-tight ${accent}`}>{value}</p>
      <p className="mt-1 text-[11px] text-ink-muted">{hint}</p>
    </Card>
  );
}

export function OpsOverviewPage() {
  const { token } = useOpsAuth();
  const [range, setRange] = useState("all");
  const [brand, setBrand] = useState("");
  const [overview, setOverview] = useState<OpsOverview | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    const now = new Date();
    const from =
      range === "today"
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
        : range === "7d"
          ? new Date(now.getTime() - 7 * 86_400_000).toISOString()
          : range === "30d"
            ? new Date(now.getTime() - 30 * 86_400_000).toISOString()
            : undefined;
    const filters = { from, brand: brand || undefined };
    try {
      const [ovRes, anRes] = await Promise.all([
        apiClient.getOpsOverview(token, filters),
        apiClient.getAnalyticsSummary(token, filters),
      ]);
      setOverview(ovRes.data);
      setAnalytics(anRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview metrics");
    } finally {
      setLoading(false);
    }
  }, [token, range, brand]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const brands = analytics?.brandPerformance.map((b) => b.brand) ?? [];

  return (
    <OpsLayout onLiveEvent={() => void loadData()}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">Operations Overview</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Live PostgreSQL metrics. Scheduled re-attempts are tracked separately from confirmed
              deliveries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-36">
              <Select
                aria-label="Date range"
                value={range}
                onChange={(e) => setRange(e.target.value)}
                options={[
                  { value: "all", label: "All time" },
                  { value: "today", label: "Today" },
                  { value: "7d", label: "Last 7 days" },
                  { value: "30d", label: "Last 30 days" },
                ]}
              />
            </div>
            <div className="w-40">
              <Select
                aria-label="Brand filter"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                options={[
                  { value: "", label: "All brands" },
                  ...brands.map((b) => ({ value: b, label: b })),
                ]}
              />
            </div>
            <Button variant="secondary" size="sm" onClick={() => void loadData()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadData()} />}

        {loading && !overview ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Card key={i} className="space-y-2 p-4">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-8 w-16" />
              </Card>
            ))}
          </div>
        ) : overview ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Total NDR Shipments" value={String(overview.totalNdr)} hint="All ingested NDR records" />
            <KpiCard label="Customers Contacted" value={String(overview.customersContacted)} hint="Outbound chat, delivered msgs, or calls" tone="jade" />
            <KpiCard label="Active Conversations" value={String(overview.activeConversations)} hint="Non-terminal chat sessions" />
            <KpiCard label="Resolved Conversations" value={String(overview.resolvedConversations)} hint="Terminal state (incl. opted-out)" />
            <KpiCard label="Reattempts Scheduled" value={String(overview.reattemptsScheduled)} hint="Confirmed in TMS (not yet delivered)" tone="marigold" />
            <KpiCard label="Confirmed Rescued" value={String(overview.confirmedRescued)} hint="TMS-confirmed DELIVERED only" tone="jade" />
            <KpiCard label="RTO Confirmed" value={String(overview.rtoConfirmed)} hint="TMS RTO_INITIATED / COMPLETED" tone="terracotta" />
            <KpiCard
              label="Rescue Percentage"
              value={overview.rescuePct !== null ? `${overview.rescuePct}%` : "Unavailable"}
              hint="Delivered / total eligible NDR cohort"
            />
            <KpiCard
              label="Reattempt Success"
              value={overview.reattemptSuccessPct !== null ? `${overview.reattemptSuccessPct}%` : "Unavailable"}
              hint="Target > 70% (delivered / scheduled)"
            />
            <KpiCard
              label="Median Resolution Time"
              value={
                overview.medianResolutionMinutes !== null
                  ? `${overview.medianResolutionMinutes} min`
                  : "Unavailable"
              }
              hint="Target < 120 min (attempted → resolved)"
            />
            <KpiCard
              label="Voice Answer Rate"
              value={overview.voiceAnswerRatePct !== null ? `${overview.voiceAnswerRatePct}%` : "No calls"}
              hint="Answered / initiated voice calls"
            />
            <KpiCard
              label="Cost / Rescued Shipment"
              value={
                overview.costPerRescuedInr !== null
                  ? `₹${overview.costPerRescuedInr}`
                  : "Cost unavailable"
              }
              hint={
                overview.pricingConfigured
                  ? "Target ≤ ₹10 per delivered rescue"
                  : "Awaiting provider pricing setup"
              }
              tone={overview.costPerRescuedInr !== null && overview.costPerRescuedInr > 10 ? "terracotta" : "default"}
            />
          </div>
        ) : null}

        {overview && (
          <div className="flex flex-wrap gap-2">
            {overview.needsHuman > 0 && (
              <Badge tone="marigold">{overview.needsHuman} awaiting human review</Badge>
            )}
            {overview.activeTakeovers > 0 && (
              <Badge tone="jade">{overview.activeTakeovers} active human takeovers</Badge>
            )}
            {overview.optedOut > 0 && (
              <Badge tone="neutral">{overview.optedOut} opted out (permanent)</Badge>
            )}
            {overview.pendingJobs > 0 && (
              <Badge tone="ink">{overview.pendingJobs} pending worker jobs</Badge>
            )}
            {overview.failedWrites > 0 && (
              <Badge tone="terracotta">{overview.failedWrites} TMS writes FAILED / UNKNOWN</Badge>
            )}
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="space-y-3">
            <h2 className="text-sm font-semibold text-ink">NDR Reason Distribution</h2>
            {analytics && analytics.ndrByReason.length > 0 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={analytics.ndrByReason.map((r) => ({
                      ...r,
                      label: REASON_SHORT_LABELS[r.reasonCode] ?? r.reasonCode,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#DDD5C4" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#536978" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#536978" }} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#2D766B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-12 text-center text-xs text-ink-muted">
                No NDR events in database for the selected filter.
              </p>
            )}
          </Card>

          <Card className="space-y-3">
            <h2 className="text-sm font-semibold text-ink">Daily NDR Volume</h2>
            {analytics && analytics.dailyNdrVolume.length > 0 ? (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.dailyNdrVolume}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DDD5C4" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#536978" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#536978" }} allowDecimals={false} />
                    <Tooltip />
                    <Line type="monotone" dataKey="count" stroke="#172B3A" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-12 text-center text-xs text-ink-muted">
                No daily time-series data yet. Sync NDR events via TMS polling or webhook.
              </p>
            )}
          </Card>
        </div>
      </div>
    </OpsLayout>
  );
}
