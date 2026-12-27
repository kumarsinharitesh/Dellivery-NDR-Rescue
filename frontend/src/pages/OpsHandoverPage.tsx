import { useCallback, useEffect, useState } from "react";
import { Hand, Play, Send } from "lucide-react";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { useToast } from "../context/ToastContext";
import { apiClient } from "../services/api";
import { Button } from "../components/ui/Button";
import { Input, Textarea } from "../components/ui/FormControls";
import { Badge, Card, ErrorState } from "../components/ui/Surface";

export function OpsHandoverPage() {
  const { token } = useOpsAuth();
  const { pushToast } = useToast();
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [unknownWrites, setUnknownWrites] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiClient.getHandoverQueue(token);
      setItems(res.items);
      setUnknownWrites(res.unknownWrites);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load handover queue");
    }
  }, [token]);

  const loadSelected = useCallback(
    async (id: string) => {
      if (!token) return;
      const res = await apiClient.getConversationDetail(token, id);
      setDetail(res.data);
    },
    [token],
  );

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  // Also refresh periodically as a backup if SSE briefly disconnects
  useEffect(() => {
    const timer = setInterval(() => {
      void loadQueue();
      if (selectedId) void loadSelected(selectedId);
    }, 8_000);
    return () => clearInterval(timer);
  }, [loadQueue, loadSelected, selectedId]);

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      pushToast({ title: okMsg, tone: "success" });
      await loadQueue();
      if (selectedId) await loadSelected(selectedId);
    } catch (err) {
      pushToast({
        title: "Action failed",
        description: err instanceof Error ? err.message : "Try again",
        tone: "error",
      });
    }
  };

  const messages = ((detail?.messages ?? []) as Array<Record<string, unknown>>);

  return (
    <OpsLayout
      onLiveEvent={(evName) => {
        void loadQueue();
        if (selectedId) void loadSelected(selectedId);
        if (evName === "takeover.needed") {
          pushToast({
            title: "Escalation received",
            description: "A customer conversation needs human assistance.",
            tone: "info",
          });
        }
      }}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">Human Takeover Workspace</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Own escalated conversations, pause AI immediately, send manual replies, and resolve
              safely.
            </p>
          </div>
          <Badge tone={items.length > 0 ? "marigold" : "jade"}>
            {items.length} awaiting / active
          </Badge>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadQueue()} />}

        {unknownWrites.length > 0 && (
          <Card className="border-marigold/60 bg-marigold-soft p-4 text-xs text-marigold-dark">
            <strong>{unknownWrites.length}</strong> TMS write operations require reconciliation or
            manual review (UNKNOWN / RECONCILING / FAILED).
          </Card>
        )}

        <div className="grid gap-5 lg:grid-cols-12">
          <Card className="space-y-2 p-3 lg:col-span-5">
            {items.length === 0 ? (
              <p className="py-12 text-center text-xs text-ink-muted">
                Escalation queue is clear.
              </p>
            ) : (
              items.map((row) => {
                const id = String(row.id);
                const ndr = (row.ndrEvent ?? {}) as Record<string, unknown>;
                const sh = (ndr.shipment ?? {}) as Record<string, unknown>;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setSelectedId(id);
                      void loadSelected(id);
                    }}
                    className={`w-full rounded-control border p-3 text-left transition ${
                      selectedId === id
                        ? "border-jade bg-jade-soft"
                        : "border-border-warm bg-ivory hover:bg-ivory-sunken/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">
                        {String(sh.awb ?? "—")}
                      </span>
                      <Badge tone={row.controlMode === "HUMAN" ? "jade" : "marigold"}>
                        {row.controlMode === "HUMAN" ? "HUMAN ACTIVE" : String(row.state)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {String(ndr.reasonCode ?? "")} · {String(row.detectedLanguage ?? "unknown")}
                    </p>
                    {Boolean((row.outcome as Record<string, unknown> | null)?.reasonSummary) && (
                      <p className="mt-1 truncate text-[10px] font-medium text-marigold-dark">
                        {String((row.outcome as Record<string, unknown>).reasonSummary)}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </Card>

          <Card className="flex flex-col gap-4 p-4 lg:col-span-7">
            {!detail || !selectedId ? (
              <p className="py-16 text-center text-xs text-ink-muted">
                Select an escalated case to take over and assist.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-warm pb-3">
                  <Badge tone={detail.controlMode === "HUMAN" ? "jade" : "marigold"}>
                    Control: {String(detail.controlMode)}
                  </Badge>
                  <div className="flex flex-wrap gap-2">
                    {detail.controlMode !== "HUMAN" ? (
                      <Button
                        size="sm"
                        onClick={() =>
                          void act(
                            () => apiClient.startTakeover(token!, selectedId, "Desk takeover"),
                            "Takeover active — AI paused",
                          )
                        }
                      >
                        <Hand className="h-3.5 w-3.5" />
                        Take Over
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void act(
                              () => apiClient.releaseTakeover(token!, selectedId, "RESUME_AI"),
                              "Resumed AI control",
                            )
                          }
                        >
                          <Play className="h-3.5 w-3.5" />
                          Resume AI
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            void act(
                              () => apiClient.releaseTakeover(token!, selectedId, "RESOLVE"),
                              "Conversation resolved",
                            )
                          }
                        >
                          Resolve
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                <div className="max-h-60 space-y-2 overflow-y-auto">
                  {messages.map((m) => (
                    <div
                      key={String(m.id)}
                      className="rounded-control border border-border-warm bg-ivory px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-ink-soft">{String(m.senderType)}: </span>
                      <span className="text-ink">{String(m.bodyRedacted)}</span>
                    </div>
                  ))}
                </div>

                {detail.controlMode === "HUMAN" && (
                  <div className="space-y-3 border-t border-border-warm pt-3">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!reply.trim()) return;
                        void act(async () => {
                          await apiClient.sendOperatorMessage(token!, selectedId, reply.trim());
                          setReply("");
                        }, "Manual reply sent");
                      }}
                      className="flex gap-2"
                    >
                      <Input
                        value={reply}
                        onChange={(e) => setReply(e.target.value)}
                        placeholder="Send manual customer message..."
                      />
                      <Button type="submit" size="sm" disabled={!reply.trim()}>
                        <Send className="h-3.5 w-3.5" />
                        Send
                      </Button>
                    </form>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!note.trim()) return;
                        void act(async () => {
                          await apiClient.addTakeoverNote(token!, selectedId, note.trim());
                          setNote("");
                        }, "Internal note saved");
                      }}
                      className="space-y-2"
                    >
                      <Textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Add internal operator note (not visible to customer)..."
                      />
                      <Button type="submit" size="sm" variant="secondary" disabled={!note.trim()}>
                        Save Internal Note
                      </Button>
                    </form>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      </div>
    </OpsLayout>
  );
}
