import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { OpsLayout } from "../layouts/OpsLayout";
import { Button } from "../components/ui/Button";
import { Badge, Card, Dialog, ErrorState, Skeleton } from "../components/ui/Surface";
import { DatePicker, Field, Select } from "../components/ui/FormControls";
import { useHealth } from "../hooks/useHealth";
import { useToast } from "../context/ToastContext";

interface OpsShellPageProps {
  section: "overview" | "ndr" | "conversations" | "analytics" | "settings";
}

const SECTION_COPY: Record<OpsShellPageProps["section"], { title: string; description: string }> = {
  overview: {
    title: "Operations Overview",
    description:
      "Shell workspace for rescue metrics, SLA countdowns, human escalations, and cost per rescued shipment.",
  },
  ndr: {
    title: "NDR Queue",
    description:
      "Filterable queue of ingested NDR events synced via TMS polling and webhooks (detailed view in Phase 5).",
  },
  conversations: {
    title: "Conversations & Takeover",
    description:
      "Real-time multilingual transcripts, explicit confirmation states, and one-click operator takeover (Phase 5).",
  },
  analytics: {
    title: "Rescue & RTO Analytics",
    description:
      "Tracks scheduled re-attempts separately from confirmed deliveries, RTO rate vs. 24% target, and unit cost ≤ ₹10.",
  },
  settings: {
    title: "System Status & Design Tokens",
    description:
      "Live backend connectivity, PostgreSQL health latency, and reusable Phase 1 UI component primitives.",
  },
};

export function OpsShellPage({ section }: OpsShellPageProps) {
  const { health, loading, error, refresh } = useHealth();
  const { pushToast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [slot, setSlot] = useState("morning");
  const copy = SECTION_COPY[section];

  return (
    <OpsLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-ink">{copy.title}</h2>
            <p className="mt-1 max-w-2xl text-sm text-ink-muted">{copy.description}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Health
          </Button>
        </div>

        {error && (
          <ErrorState
            title="Could not reach backend /health"
            message={error}
            onRetry={() => void refresh()}
          />
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">API Status</p>
            {loading ? (
              <Skeleton className="mt-2 h-7 w-24" />
            ) : (
              <div className="mt-2 flex items-center gap-2">
                <Badge tone={health?.status === "ok" ? "jade" : "terracotta"}>
                  {health?.status ?? "offline"}
                </Badge>
              </div>
            )}
          </Card>

          <Card>
            <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">PostgreSQL</p>
            {loading ? (
              <Skeleton className="mt-2 h-7 w-28" />
            ) : (
              <p className="mt-2 text-lg font-semibold tabular-nums text-ink">
                {health?.database.connected ? `${health.database.latencyMs} ms` : "Disconnected"}
              </p>
            )}
          </Card>

          <Card>
            <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">SSE Clients</p>
            {loading ? (
              <Skeleton className="mt-2 h-7 w-16" />
            ) : (
              <p className="mt-2 text-lg font-semibold tabular-nums text-ink">
                {health?.sseClients ?? 0}
              </p>
            )}
          </Card>

          <Card>
            <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Unit Cost Target</p>
            <p className="mt-2 text-lg font-semibold tabular-nums text-jade">≤ ₹10 / rescue</p>
          </Card>
        </div>

        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">Phase 1 Form & Dialog Primitives</h3>
              <p className="text-xs text-ink-muted">
                Verified warm neutral surfaces, Sunday-blocked date picker, and accessible controls.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  pushToast({
                    title: "Toast system ready",
                    description: "Notifications respect Warm Ivory & Deep Ink contrast.",
                    tone: "success",
                  })
                }
              >
                Test Toast
              </Button>
              <Button size="sm" onClick={() => setDialogOpen(true)}>
                Open Dialog
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Re-attempt Slot"
              htmlFor="slot-select"
              hint="Allowed slots per Dellivery policy."
            >
              <Select
                id="slot-select"
                value={slot}
                onChange={(e) => setSlot(e.target.value)}
                options={[
                  { value: "morning", label: "Morning" },
                  { value: "afternoon", label: "Afternoon" },
                  { value: "evening", label: "Evening" },
                ]}
              />
            </Field>
            <Field
              label="Re-attempt Date"
              htmlFor="reattempt-date"
              hint="Sundays are blocked automatically in UI & validator."
            >
              <DatePicker id="reattempt-date" disallowSundays />
            </Field>
          </div>
        </Card>

        <Dialog
          open={dialogOpen}
          title="Operations Dialog Preview"
          description="Detailed NDR workflow drawers and human takeover actions arrive in Phase 5."
          onClose={() => setDialogOpen(false)}
        >
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setDialogOpen(false)}>
              Close
            </Button>
          </div>
        </Dialog>
      </div>
    </OpsLayout>
  );
}
