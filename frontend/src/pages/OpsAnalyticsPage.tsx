import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { apiClient } from "../services/api";
import type { AnalyticsSummary } from "../types/api";
import { Card, ErrorState } from "../components/ui/Surface";

const PALETTE = ["#172B3A", "#2D766B", "#E8B45B", "#CF684D", "#536978"];

export function OpsAnalyticsPage() {
  const { token } = useOpsAuth();
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiClient.getAnalyticsSummary(token);
      setData(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <OpsLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">Operational Analytics</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Backed strictly by PostgreSQL records. Missing cost rates are shown as unavailable
            rather than zero.
          </p>
        </div>

        {error && <ErrorState message={error} onRetry={() => void load()} />}

        {data && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="space-y-3">
              <h2 className="text-sm font-semibold text-ink">Conversation Outcomes</h2>
              {data.outcomesByAction.length === 0 ? (
                <p className="py-12 text-center text-xs text-ink-muted">No outcomes recorded yet.</p>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.outcomesByAction}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DDD5C4" />
                      <XAxis dataKey="action" tick={{ fontSize: 10, fill: "#536978" }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#536978" }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#172B3A" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <h2 className="text-sm font-semibold text-ink">Language Distribution</h2>
              {data.languageDistribution.length === 0 ? (
                <p className="py-12 text-center text-xs text-ink-muted">No conversation languages yet.</p>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.languageDistribution}
                        dataKey="count"
                        nameKey="language"
                        outerRadius={88}
                        label
                      >
                        {data.languageDistribution.map((_, idx) => (
                          <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <h2 className="text-sm font-semibold text-ink">Brand Performance (Total vs Delivered vs RTO)</h2>
              {data.brandPerformance.length === 0 ? (
                <p className="py-12 text-center text-xs text-ink-muted">No shipment data yet.</p>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.brandPerformance}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DDD5C4" />
                      <XAxis dataKey="brand" tick={{ fontSize: 10, fill: "#536978" }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#536978" }} />
                      <Tooltip />
                      <Bar dataKey="total" fill="#172B3A" />
                      <Bar dataKey="delivered" fill="#2D766B" />
                      <Bar dataKey="rto" fill="#CF684D" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <h2 className="text-sm font-semibold text-ink">Voice Call Statuses &amp; Sarvam Usage</h2>
              {data.voiceByStatus.length === 0 ? (
                <p className="py-4 text-xs text-ink-muted">No voice calls recorded yet.</p>
              ) : (
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.voiceByStatus}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DDD5C4" />
                      <XAxis dataKey="status" tick={{ fontSize: 10, fill: "#536978" }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#536978" }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#E8B45B" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="grid gap-2 border-t border-border-warm pt-3 text-xs text-ink-soft sm:grid-cols-2">
                <div>LLM Requests: <strong className="tabular-nums text-ink">{data.modelUsage.requests}</strong></div>
                <div>Total Tokens: <strong className="tabular-nums text-ink">{data.modelUsage.totalTokens}</strong></div>
                <div className="sm:col-span-2">
                  Known LLM Cost:{" "}
                  <strong className="text-ink">
                    {data.modelUsage.totalCostInr !== null
                      ? `₹${data.modelUsage.totalCostInr.toFixed(4)}`
                      : "Unavailable (pricing not configured)"}
                  </strong>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </OpsLayout>
  );
}
