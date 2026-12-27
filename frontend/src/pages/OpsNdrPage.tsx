import { useCallback, useEffect, useState } from "react";
import { ExternalLink, MessageSquarePlus, Search, X } from "lucide-react";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { useToast } from "../context/ToastContext";
import { apiClient } from "../services/api";
import type { NdrListItem } from "../types/api";
import { Button } from "../components/ui/Button";
import { Input, Select } from "../components/ui/FormControls";
import { Badge, Card, ErrorState, Skeleton } from "../components/ui/Surface";

export function OpsNdrPage() {
  const { token } = useOpsAuth();
  const { pushToast } = useToast();
  const [items, setItems] = useState<NdrListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [state, setState] = useState("");
  const [paymentMode, setPaymentMode] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);

  const loadList = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listNdr(token, {
        page,
        limit: 20,
        search: search.trim() || undefined,
        reasonCode: reasonCode || undefined,
        state: state || undefined,
        paymentMode: paymentMode || undefined,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load NDR queue");
    } finally {
      setLoading(false);
    }
  }, [token, page, search, reasonCode, state, paymentMode]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = async (id: string) => {
    if (!token) return;
    try {
      const res = await apiClient.getNdrDetail(token, id);
      setDetail(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load shipment details");
    }
  };

  const openChatForNdr = async (ndrEventId: string) => {
    if (!token) return;
    try {
      const res = await apiClient.startConversationForNdr(token, ndrEventId);
      window.open(`/chat/${res.customerToken}`, "_blank", "noopener,noreferrer");
      pushToast({ title: "Customer chat link ready", tone: "success" });
      await loadList();
    } catch (err) {
      pushToast({
        title: "Could not open chat",
        description: err instanceof Error ? err.message : "Try again",
        tone: "error",
      });
    }
  };

  const launchDemoChat = async () => {
    try {
      const res = await apiClient.createDemoConversation({
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        language: "en",
      });
      window.open(`/chat/${res.customerToken}`, "_blank", "noopener,noreferrer");
      pushToast({ title: "Demo NDR & customer chat launched", tone: "success" });
      await loadList();
    } catch (err) {
      pushToast({
        title: "Demo launch failed",
        description: err instanceof Error ? err.message : "Available in dev/staging only",
        tone: "error",
      });
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 20));
  const detailShipment = (detail?.shipment ?? null) as Record<string, unknown> | null;
  const detailTimeline = ((detailShipment?.timelineEvents ?? []) as Array<Record<string, unknown>>);
  const detailWrites = ((detailShipment?.tmsWriteIntents ?? []) as Array<Record<string, unknown>>);

  return (
    <OpsLayout onLiveEvent={() => void loadList()}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">NDR Shipments</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Server-side paginated NDR queue ({total} total records). Click any row to inspect its
              shipment timeline and TMS writes.
            </p>
          </div>
          <Button size="sm" onClick={() => void launchDemoChat()}>
            <MessageSquarePlus className="h-3.5 w-3.5" />
            New Demo Chat
          </Button>
        </div>

        <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" />
            <Input
              className="pl-9"
              placeholder="Search AWB..."
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              aria-label="Search by AWB"
            />
          </div>
          <Select
            aria-label="Filter by NDR reason"
            value={reasonCode}
            onChange={(e) => {
              setPage(1);
              setReasonCode(e.target.value);
            }}
            options={[
              { value: "", label: "All reasons" },
              { value: "CUSTOMER_NOT_REACHABLE", label: "Not Reachable" },
              { value: "ADDRESS_ISSUE", label: "Address Issue" },
              { value: "FUTURE_DELIVERY_REQUESTED", label: "Future Delivery" },
              { value: "CUSTOMER_REFUSED", label: "Customer Refused" },
              { value: "COD_NOT_READY", label: "COD Not Ready" },
            ]}
          />
          <Select
            aria-label="Filter by NDR status"
            value={state}
            onChange={(e) => {
              setPage(1);
              setState(e.target.value);
            }}
            options={[
              { value: "", label: "All statuses" },
              { value: "NEW", label: "New" },
              { value: "CONTACTED", label: "Contacted" },
              { value: "NEEDS_HUMAN", label: "Needs Human" },
              { value: "RESOLVED", label: "Resolved" },
              { value: "OPTED_OUT", label: "Opted Out" },
            ]}
          />
          <Select
            aria-label="Filter by payment mode"
            value={paymentMode}
            onChange={(e) => {
              setPage(1);
              setPaymentMode(e.target.value);
            }}
            options={[
              { value: "", label: "All payment modes" },
              { value: "COD", label: "COD" },
              { value: "PREPAID", label: "Prepaid" },
            ]}
          />
        </Card>

        {error && <ErrorState message={error} onRetry={() => void loadList()} />}

        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="border-b border-border-warm bg-ivory-sunken/70 text-[11px] uppercase tracking-wide text-ink-soft">
                <tr>
                  <th className="px-4 py-3">AWB</th>
                  <th className="px-4 py-3">Brand</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3">Language</th>
                  <th className="px-4 py-3">Attempt</th>
                  <th className="px-4 py-3">NDR State</th>
                  <th className="px-4 py-3">Conversation</th>
                  <th className="px-4 py-3">Voice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-warm">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="p-4">
                      <Skeleton className="h-8 w-full" />
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-ink-muted">
                      No NDR shipments match your filters.
                    </td>
                  </tr>
                ) : (
                  items.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => void openDetail(row.id)}
                      className="cursor-pointer transition hover:bg-ivory-sunken/40"
                    >
                      <td className="px-4 py-3 font-mono font-medium text-ink">
                        {row.shipment.awb}
                      </td>
                      <td className="px-4 py-3 text-ink-soft">{row.shipment.brand}</td>
                      <td className="px-4 py-3">{row.reasonCode.replace(/_/g, " ")}</td>
                      <td className="px-4 py-3 uppercase text-ink-muted">
                        {row.conversation?.detectedLanguage ?? row.preferredLanguage ?? "—"}
                      </td>
                      <td className="px-4 py-3 tabular-nums">#{row.attemptNo}</td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            row.state === "RESOLVED"
                              ? "jade"
                              : row.state === "NEEDS_HUMAN"
                                ? "marigold"
                                : row.state === "OPTED_OUT"
                                  ? "terracotta"
                                  : "neutral"
                          }
                        >
                          {row.state}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-ink-soft">
                        {row.conversation?.state ?? "Not started"}
                      </td>
                      <td className="px-4 py-3 text-ink-muted">
                        {row.voiceCalls[0]?.status ?? "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-border-warm px-4 py-3 text-xs text-ink-muted">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </Card>

        {/* Shipment Detail Drawer */}
        {detail && detailShipment && (
          <div className="fixed inset-0 z-50 flex justify-end bg-ink/40">
            <div className="flex h-full w-full max-w-xl flex-col bg-ivory-raised shadow-2xl">
              <div className="flex items-center justify-between border-b border-border-warm px-5 py-4">
                <div>
                  <p className="font-mono text-sm font-bold text-ink">
                    {String(detailShipment.awb)}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {String(detailShipment.brand)} · {String(detailShipment.deliveryStatus)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetail(null)}
                  className="rounded p-1.5 hover:bg-ivory-sunken"
                  aria-label="Close detail drawer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => void openChatForNdr(String(detail.id))}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Customer Chat
                  </Button>
                </div>
                <section className="space-y-2">
                  <h2 className="font-semibold uppercase tracking-wide text-ink-soft">
                    TMS Write Operations
                  </h2>
                  {detailWrites.length === 0 ? (
                    <p className="text-ink-muted">No TMS mutations queued yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {detailWrites.map((w) => (
                        <div
                          key={String(w.id)}
                          className="rounded-control border border-border-warm bg-ivory p-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-ink">
                              {String(w.actionType)}
                            </span>
                            <Badge
                              tone={
                                w.status === "SUCCEEDED"
                                  ? "jade"
                                  : w.status === "UNKNOWN" || w.status === "RECONCILING"
                                    ? "marigold"
                                    : w.status === "FAILED"
                                      ? "terracotta"
                                      : "neutral"
                              }
                            >
                              {String(w.status)}
                            </Badge>
                          </div>
                          <p className="mt-1 font-mono text-[10px] text-ink-muted">
                            Key: {String(w.idempotencyKey)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-2">
                  <h2 className="font-semibold uppercase tracking-wide text-ink-soft">
                    Shipment Timeline
                  </h2>
                  {detailTimeline.length === 0 ? (
                    <p className="text-ink-muted">No timeline events persisted yet.</p>
                  ) : (
                    <ol className="space-y-2 border-l-2 border-border-warm pl-4">
                      {detailTimeline.map((ev) => (
                        <li key={String(ev.id)} className="relative">
                          <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-jade" />
                          <p className="font-semibold text-ink">{String(ev.eventType)}</p>
                          <p className="text-ink-soft">{String(ev.summary)}</p>
                          <p className="text-[10px] text-ink-muted">
                            {new Date(String(ev.occurredAt)).toLocaleString()} ·{" "}
                            {String(ev.actorType)}
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}
      </div>
    </OpsLayout>
  );
}
