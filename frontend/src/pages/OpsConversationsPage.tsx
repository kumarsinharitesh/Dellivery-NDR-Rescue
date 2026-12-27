import { useCallback, useEffect, useState } from "react";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { apiClient } from "../services/api";
import { Select } from "../components/ui/FormControls";
import { Badge, Card, ErrorState } from "../components/ui/Surface";

export function OpsConversationsPage() {
  const { token } = useOpsAuth();
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [stateFilter, setStateFilter] = useState("");
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiClient.listConversations(token, {
        limit: 50,
        state: stateFilter || undefined,
      });
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversations");
    }
  }, [token, stateFilter]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openConv = async (id: string) => {
    if (!token) return;
    try {
      const res = await apiClient.getConversationDetail(token, id);
      setSelected(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversation transcript");
    }
  };

  const messages = ((selected?.messages ?? []) as Array<Record<string, unknown>>);

  return (
    <OpsLayout onLiveEvent={() => void loadList()}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">Conversations</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Redacted multilingual transcripts and confirmed outcomes (raw prompts hidden).
            </p>
          </div>
          <div className="w-48">
            <Select
              aria-label="Filter conversation state"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              options={[
                { value: "", label: "All states" },
                { value: "WAITING_CUSTOMER", label: "Waiting Customer" },
                { value: "AWAITING_CONFIRMATION", label: "Awaiting Confirmation" },
                { value: "NEEDS_HUMAN", label: "Needs Human" },
                { value: "RESOLVED", label: "Resolved" },
                { value: "OPTED_OUT", label: "Opted Out" },
                { value: "CLOSED", label: "Closed" },
              ]}
            />
          </div>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadList()} />}

        <div className="grid gap-5 lg:grid-cols-12">
          <Card className="space-y-2 p-3 lg:col-span-5">
            {items.length === 0 ? (
              <p className="py-12 text-center text-xs text-ink-muted">No conversations found.</p>
            ) : (
              items.map((item) => {
                const ndr = (item.ndrEvent ?? {}) as Record<string, unknown>;
                const sh = (ndr.shipment ?? {}) as Record<string, unknown>;
                const id = String(item.id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => void openConv(id)}
                    className={`w-full rounded-control border p-3 text-left transition ${
                      selected?.id === id
                        ? "border-jade bg-jade-soft"
                        : "border-border-warm bg-ivory hover:bg-ivory-sunken/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">
                        {String(sh.awb ?? "—")}
                      </span>
                      <Badge
                        tone={
                          item.state === "RESOLVED"
                            ? "jade"
                            : item.controlMode === "HUMAN" || item.state === "NEEDS_HUMAN"
                              ? "marigold"
                              : "neutral"
                        }
                      >
                        {String(item.state)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {String(sh.brand ?? "")} · {String(item.detectedLanguage ?? "unknown")} ·{" "}
                      {String(item.controlMode)}
                    </p>
                  </button>
                );
              })
            )}
          </Card>

          <Card className="flex min-h-[380px] flex-col gap-3 p-4 lg:col-span-7">
            {!selected ? (
              <p className="m-auto text-xs text-ink-muted">
                Select a conversation on the left to inspect its redacted transcript.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-border-warm pb-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      State: {String(selected.state)} · Mode: {String(selected.controlMode)}
                    </p>
                    <p className="text-xs text-ink-muted">
                      Language: {String(selected.detectedLanguage ?? "unknown")}
                    </p>
                  </div>
                </div>
                <div className="flex-1 space-y-2.5 overflow-y-auto">
                  {messages.map((m) => {
                    const inbound = m.direction === "INBOUND";
                    return (
                      <div
                        key={String(m.id)}
                        className={`flex flex-col ${inbound ? "items-start" : "items-end"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                            inbound
                              ? "border border-border-warm bg-ivory text-ink"
                              : "bg-ink text-ivory"
                          }`}
                        >
                          {String(m.bodyRedacted)}
                        </div>
                        <span className="mt-0.5 text-[10px] text-ink-muted">
                          {String(m.senderType)} ·{" "}
                          {new Date(String(m.createdAt)).toLocaleTimeString()}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </OpsLayout>
  );
}
