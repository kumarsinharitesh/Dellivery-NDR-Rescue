import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Hash,
  Headset,
  MapPin,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Sun,
  Sunrise,
  Sunset,
  VolumeX,
  X,
} from "lucide-react";
import { CustomerLayout } from "../layouts/CustomerLayout";
import { Button } from "../components/ui/Button";
import { Badge, Card, ErrorState, Skeleton } from "../components/ui/Surface";
import { useBrowserVoiceChat } from "../hooks/useBrowserVoiceChat";
import { apiClient, ApiClientError } from "../services/api";
import type { CustomerMessage, CustomerStatus } from "../types/api";

const REASON_LABELS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Missed delivery — let's reschedule",
  ADDRESS_ISSUE: "Update your delivery address securely",
  FUTURE_DELIVERY_REQUESTED: "Pick a convenient delivery day",
  CUSTOMER_REFUSED: "Confirm whether you still want this order",
  COD_NOT_READY: "Prefer to pay online instead?",
};

const QUICK_REPLIES_BY_REASON: Record<string, string[]> = {
  CUSTOMER_NOT_REACHABLE: [
    "I am available today",
    "Deliver tomorrow",
    "I no longer need the order",
    "Talk to support",
  ],
  FUTURE_DELIVERY_REQUESTED: ["Morning slot", "Afternoon slot", "Evening slot", "Talk to support"],
  CUSTOMER_REFUSED: ["I still want this order", "Please return the order", "Talk to support"],
  COD_NOT_READY: ["Switch to online payment", "Deliver tomorrow", "Please return the order"],
  ADDRESS_ISSUE: ["I want to update my address", "Talk to support"],
};

function formatHumanDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  const todayStr = nowIst.toISOString().slice(0, 10);
  const tomorrowIst = new Date(nowIst.getTime() + 86_400_000).toISOString().slice(0, 10);
  const label = dt.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  if (isoDate === todayStr) return `Today · ${label}`;
  if (isoDate === tomorrowIst) return `Tomorrow · ${label}`;
  return label;
}

const SLOT_OPTIONS = [
  { id: "morning", label: "Morning", sub: "9 AM – 1 PM", Icon: Sunrise },
  { id: "afternoon", label: "Afternoon", sub: "1 PM – 5 PM", Icon: Sun },
  { id: "evening", label: "Evening", sub: "5 PM – 8 PM", Icon: Sunset },
] as const;

export function CustomerChatPage() {
  const { conversationToken } = useParams<{ conversationToken: string }>();
  const [status, setStatus] = useState<CustomerStatus | null>(null);
  const [messages, setMessages] = useState<CustomerMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<string>("morning");
  const [copiedToken, setCopiedToken] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const handleCopyTrackingCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2_000);
    } catch {
      // clipboard unavailable in restricted contexts
    }
  };

  const loadSession = useCallback(async (silent = false) => {
    if (!conversationToken) {
      setStatus(null);
      setMessages([]);
      setExpired(true);
      setError("Missing secure conversation link.");
      setLoading(false);
      return;
    }
    if (!silent) {
      setLoading(true);
      setError(null);
      setExpired(false);
    }
    try {
      // Validate session token with /status FIRST so an invalid/expired token fails fast
      // with a single 401 instead of firing duplicate parallel 401 requests.
      const st = await apiClient.getCustomerStatus(conversationToken);
      const msgRes = await apiClient.getCustomerMessages(conversationToken);
      setStatus(st);
      setMessages(msgRes.items);
      const firstDate = st.availableDatesIst[0];
      if (firstDate) {
        setSelectedDate((prev) => prev || firstDate);
      }
    } catch (err) {
      if (!silent) {
        setStatus(null);
        setMessages([]);
      }
      if (err instanceof ApiClientError && err.status === 401) {
        setStatus(null);
        setMessages([]);
        setExpired(true);
        setError(
          "This secure delivery link is invalid or has expired. Please use the latest link sent to your phone.",
        );
      } else if (!silent) {
        setError(err instanceof Error ? err.message : "Unable to load delivery assistance.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [conversationToken]);

  useEffect(() => {
    void loadSession(false);
  }, [loadSession]);

  const voice = useBrowserVoiceChat({
    conversationToken,
    onTurnComplete: () => void loadSession(true),
  });
  const voiceOpen = voice.state !== "inactive" && voice.state !== "ended";

  // Smooth auto-scroll on new messages or typing state
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, sending]);

  // Gentle live refresh ONLY while waiting on human specialist (never when expired/401!)
  useEffect(() => {
    if (expired || !status) return;
    if (status.state !== "NEEDS_HUMAN" && !status.humanAssisted && status.state !== "RECONCILING") {
      return;
    }
    const timer = setInterval(() => {
      void loadSession(true);
    }, 5_000);
    return () => clearInterval(timer);
  }, [expired, status, loadSession]);

  const handleSend = async (text: string) => {
    if (!conversationToken || !text.trim() || sending) return;
    const outgoing = text.trim();
    const optimisticId = `tmp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        direction: "INBOUND",
        senderType: "CUSTOMER",
        bodyRedacted: outgoing,
        language: status?.language ?? "english",
        createdAt: new Date().toISOString(),
      },
    ]);
    setDraft("");
    setSending(true);
    setError(null);
    try {
      const clientMsgId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await apiClient.sendCustomerMessage(conversationToken, outgoing, clientMsgId);
      await loadSession(true);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setDraft(outgoing);
      setError(err instanceof Error ? err.message : "Message could not be sent. Please retry.");
    } finally {
      setSending(false);
    }
  };

  const handleConfirm = async () => {
    if (!conversationToken || sending) return;
    setSending(true);
    setError(null);
    try {
      await apiClient.confirmCustomerProposal(conversationToken);
      await loadSession(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm your choice right now.");
    } finally {
      setSending(false);
    }
  };

  const handleLanguageChange = async (language: string) => {
    if (!conversationToken) return;
    try {
      await apiClient.updateCustomerLanguage(conversationToken, language);
      await loadSession(true);
    } catch {
      // keep existing UI language
    }
  };

  const isTerminal =
    status?.state === "RESOLVED" || status?.state === "CLOSED" || status?.state === "OPTED_OUT";
  const isReconciling = status?.state === "RECONCILING";
  const isEscalated = status?.state === "NEEDS_HUMAN" || Boolean(status?.humanAssisted);
  const reasonQuickReplies = status ? (QUICK_REPLIES_BY_REASON[status.order.reasonCode] ?? []) : [];

  return (
    <CustomerLayout>
      <div className="flex flex-1 flex-col gap-3">
        {loading && !status && (
          <Card className="space-y-3 rounded-2xl p-5">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-28 w-full" />
          </Card>
        )}

        {error && (
          <ErrorState
            title={expired ? "Link expired or invalid" : "Connection issue"}
            message={error}
            onRetry={expired ? undefined : () => void loadSession(false)}
          />
        )}

        {expired && (
          <div className="text-center">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-jade hover:text-jade-dark"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Back to Dellivery home
            </Link>
          </div>
        )}

        {status && (
          <>
            {/* Compact Order Context Strip */}
            <div className="rounded-2xl border border-border-warm bg-ivory-raised p-3.5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-ink">{status.order.brand}</span>
                    <span className="text-border-strong">·</span>
                    <span className="text-xs text-ink-muted">{status.order.city}</span>
                    <span className="text-border-strong">·</span>
                    <span className="rounded-full bg-ivory-sunken px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink">
                      COD ₹{status.order.codAmountInr}
                    </span>
                  </div>
                  <h1 className="mt-1 text-sm font-semibold text-ink">
                    {REASON_LABELS[status.order.reasonCode] ?? "Delivery Assistance"}
                  </h1>
                </div>
                <Badge
                  tone={
                    status.state === "RESOLVED"
                      ? "jade"
                      : status.state === "OPTED_OUT" || status.state === "CLOSED"
                        ? "neutral"
                        : isEscalated || isReconciling
                          ? "marigold"
                          : "ink"
                  }
                >
                  {isEscalated ? "SUPPORT TEAM" : status.state.replace(/_/g, " ")}
                </Badge>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border-warm/80 pt-2.5 text-[11px]">
                {status.trackingCode ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyTrackingCode(status.trackingCode!)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-jade/25 bg-jade-soft px-2 py-1 font-mono text-[11px] font-bold text-jade-dark transition hover:bg-jade/15"
                    title="Copy token number to return to this chat later"
                  >
                    <Hash className="h-3 w-3" />
                    {status.trackingCode}
                    {copiedToken ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-ink-muted">
                    Assistant remembers your conversation
                  </span>
                )}
                <div className="flex items-center gap-1.5">
                  <label htmlFor="cust-lang" className="text-ink-muted">
                    Language
                  </label>
                  <select
                    id="cust-lang"
                    value={status.language ?? "english"}
                    onChange={(e) => void handleLanguageChange(e.target.value)}
                    className="rounded-lg border border-border-strong bg-ivory px-2 py-1 text-[11px] font-medium text-ink focus:border-jade focus:outline-none"
                  >
                    <option value="english">English</option>
                    <option value="hinglish">Hinglish</option>
                    <option value="hindi">हिन्दी</option>
                    <option value="tamil">தமிழ்</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Dev-only honest notice when TMS_API_KEY is unset */}
            {status.localDemoNoTms && !isTerminal && (
              <div className="flex items-center gap-2 rounded-xl border border-marigold/45 bg-marigold-soft px-3.5 py-2 text-[11px] text-marigold-dark">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Local preview: <code className="font-mono font-semibold">TMS_API_KEY</code> is
                  not set in <code className="font-mono">.env</code> — confirming will hand off to
                  Support instead of calling the live courier API.
                </span>
              </div>
            )}

            {/* Escalation / Reconciling Live Banners */}
            {isEscalated && !isTerminal && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-jade/30 bg-jade-soft px-4 py-3 text-xs text-jade-dark shadow-sm">
                <Headset className="h-4 w-4 shrink-0" />
                <span>
                  A Dellivery support specialist has your conversation and will reply right here.
                  This chat updates automatically.
                </span>
              </div>
            )}

            {isReconciling && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-marigold/50 bg-marigold-soft px-4 py-3 text-xs text-marigold-dark shadow-sm">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  We received your confirmation and are verifying your update with our delivery
                  system. Please hold on briefly.
                </span>
              </div>
            )}

            {/* Main Chat Surface */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-border-warm bg-ivory-raised shadow-sm">
              {/* Message Feed */}
              <div
                className="flex min-h-[340px] flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4"
                role="log"
                aria-live="polite"
              >
                {messages.length === 0 && (
                  <p className="m-auto text-center text-xs text-ink-muted">
                    Say hello or choose an option below to get started.
                  </p>
                )}

                {messages.map((msg) => {
                  const isCustomer = msg.direction === "INBOUND";
                  const isHuman = msg.senderType === "HUMAN_OPERATOR";
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-2 ${isCustomer ? "justify-end" : "justify-start"}`}
                    >
                      {!isCustomer && (
                        <div
                          className={`mb-5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-ivory shadow-sm ${
                            isHuman ? "bg-jade" : "bg-ink"
                          }`}
                          aria-hidden="true"
                        >
                          {isHuman ? "S" : "D"}
                        </div>
                      )}
                      <div className={`flex max-w-[82%] flex-col ${isCustomer ? "items-end" : "items-start"}`}>
                        <div
                          className={`whitespace-pre-wrap break-words px-3.5 py-2.5 text-[14px] leading-relaxed shadow-sm ${
                            isCustomer
                              ? "rounded-2xl rounded-br-md bg-ink text-ivory"
                              : isHuman
                                ? "rounded-2xl rounded-bl-md border border-jade/25 bg-jade-soft text-ink"
                                : "rounded-2xl rounded-bl-md border border-border-warm bg-[#F8F5EE] text-ink"
                          }`}
                        >
                          {msg.bodyRedacted}
                        </div>
                        <span className="mt-1 px-1 text-[10px] text-ink-muted">
                          {isCustomer ? "You" : isHuman ? "Dellivery Specialist" : "Dellivery"} ·{" "}
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    </div>
                  );
                })}

                {sending && (
                  <div className="flex items-end gap-2">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-ivory">
                      D
                    </div>
                    <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-border-warm bg-[#F8F5EE] px-4 py-3">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-muted [animation-delay:-0.3s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-muted [animation-delay:-0.15s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-muted" />
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Interactive Action Tray */}
              <div className="space-y-3 border-t border-border-warm/80 bg-[#FAF7F0] px-4 py-3">
                {/* Secure Address Form Entry */}
                {(status.order.reasonCode === "ADDRESS_ISSUE" ||
                  status.state === "COLLECTING_ADDRESS") &&
                  !isTerminal && (
                    <Link
                      to={`/chat/${conversationToken}/address`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-jade/35 bg-jade-soft px-4 py-3 text-xs font-semibold text-jade-dark transition hover:bg-jade/15"
                    >
                      <span className="flex items-center gap-2">
                        <MapPin className="h-4 w-4" />
                        Open secure address correction form
                      </span>
                      <span>→</span>
                    </Link>
                  )}

                {/* Confirmation Card */}
                {status.state === "AWAITING_CONFIRMATION" && status.proposedAction && (
                  <div className="space-y-3 rounded-xl border border-jade/40 bg-jade-soft p-3.5 shadow-sm">
                    <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                      <CalendarClock className="h-4 w-4 text-jade" />
                      Please confirm your selection
                    </div>
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-ivory-raised/80 p-2.5 text-xs">
                      <div>
                        <p className="text-[10px] uppercase tracking-wide text-ink-muted">Action</p>
                        <p className="font-semibold text-ink">
                          {String(status.proposedAction.type ?? "").replace(/_/g, " ")}
                        </p>
                      </div>
                      {Boolean(status.proposedAction.date) && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wide text-ink-muted">Date</p>
                          <p className="font-semibold text-ink">
                            {formatHumanDate(String(status.proposedAction.date))}
                          </p>
                        </div>
                      )}
                      {Boolean(status.proposedAction.slot) && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wide text-ink-muted">Slot</p>
                          <p className="font-semibold capitalize text-ink">
                            {String(status.proposedAction.slot)}
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => void handleConfirm()} disabled={sending}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Confirm
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleSend("I want to change the date or slot")}
                        disabled={sending}
                      >
                        Change details
                      </Button>
                    </div>
                  </div>
                )}

                {/* Visual Date & Slot Picker (No Sundays — backend-authored IST dates!) */}
                {!isTerminal &&
                  !isReconciling &&
                  !isEscalated &&
                  status.state !== "AWAITING_CONFIRMATION" &&
                  (status.order.reasonCode === "CUSTOMER_NOT_REACHABLE" ||
                    status.order.reasonCode === "FUTURE_DELIVERY_REQUESTED") &&
                  status.availableDatesIst.length > 0 && (
                    <div className="space-y-2.5 rounded-xl border border-border-warm bg-ivory-raised p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                        Choose a delivery slot
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {status.availableDatesIst.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setSelectedDate(d)}
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                              selectedDate === d
                                ? "border-ink bg-ink text-ivory"
                                : "border-border-strong bg-ivory text-ink hover:border-jade"
                            }`}
                          >
                            {formatHumanDate(d)}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {SLOT_OPTIONS.map(({ id, label, sub, Icon }) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setSelectedSlot(id)}
                            className={`flex flex-col items-center rounded-lg border px-2 py-2 text-center transition ${
                              selectedSlot === id
                                ? "border-jade bg-jade-soft text-jade-dark"
                                : "border-border-warm bg-ivory text-ink-soft hover:border-jade/50"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span className="mt-1 text-[11px] font-semibold">{label}</span>
                            <span className="text-[9px] text-ink-muted">{sub}</span>
                          </button>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        className="w-full"
                        disabled={sending || !selectedDate}
                        onClick={() =>
                          void handleSend(
                            `Please deliver on ${selectedDate} in the ${selectedSlot} slot`,
                          )
                        }
                      >
                        Request {formatHumanDate(selectedDate)} · {selectedSlot}
                      </Button>
                    </div>
                  )}

                {/* Quick Reply Chips */}
                {!isTerminal && !isReconciling && !isEscalated && reasonQuickReplies.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {reasonQuickReplies.map((reply) => (
                      <button
                        key={reply}
                        type="button"
                        disabled={sending}
                        onClick={() => void handleSend(reply)}
                        className="rounded-full border border-border-strong bg-ivory-raised px-3 py-1.5 text-xs font-medium text-ink shadow-xs transition hover:border-jade hover:bg-jade-soft disabled:opacity-50"
                      >
                        {reply}
                      </button>
                    ))}
                  </div>
                )}

                {/* Save Your Token Number Card (visible on ended, escalated, or verifying chats) */}
                {status.trackingCode && (isTerminal || isEscalated || isReconciling) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-marigold/60 bg-marigold-soft p-3.5 text-xs text-marigold-dark">
                    <div className="space-y-0.5">
                      <p className="font-bold text-ink">Save your token number to track updates</p>
                      <p className="text-[11px] text-ink-soft">
                        Enter this on the Dellivery homepage anytime to reopen this chat.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyTrackingCode(status.trackingCode!)}
                      className="inline-flex items-center gap-2 rounded-lg border border-ink/15 bg-ivory-raised px-3 py-1.5 font-mono text-sm font-bold tracking-wider text-ink shadow-xs transition hover:bg-ivory"
                    >
                      {status.trackingCode}
                      {copiedToken ? (
                        <Check className="h-4 w-4 text-jade" />
                      ) : (
                        <Copy className="h-4 w-4 text-ink-muted" />
                      )}
                    </button>
                  </div>
                )}

                {/* Terminal Completion Banner */}
                {isTerminal && (
                  <div className="flex items-center gap-2 rounded-xl border border-jade/30 bg-jade-soft px-3.5 py-2.5 text-xs text-jade-dark">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      {status.state === "OPTED_OUT"
                        ? "You are opted out. We will not send any further messages."
                        : status.outcome?.action === "REATTEMPT"
                          ? "Your re-attempt has been scheduled (delivery is still pending courier run)."
                          : status.outcome?.action === "ADDRESS_UPDATE"
                            ? "Your delivery address has been updated."
                            : status.outcome?.action === "PREPAID"
                              ? "Your payment mode has been updated (payment pending)."
                              : status.outcome?.action === "RTO"
                                ? "Your return request has been recorded."
                                : "This conversation is now closed."}
                    </span>
                  </div>
                )}

                {/* In-Browser Multilingual Voice Mode Panel (separate from Exotel outbound calls) */}
                {!isTerminal && voice.state !== "inactive" && (
                  <div className="space-y-2.5 rounded-xl border border-jade/35 bg-jade-soft/75 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`flex h-2.5 w-2.5 rounded-full ${
                            voice.state === "listening"
                              ? "animate-pulse bg-jade"
                              : voice.state === "speaking"
                                ? "animate-pulse bg-ink"
                                : voice.state === "processing" || voice.state === "connecting"
                                  ? "animate-pulse bg-marigold-dark"
                                  : voice.state === "permission_denied" || voice.state === "error"
                                    ? "bg-terracotta"
                                    : "bg-ink-muted"
                          }`}
                        />
                        <span className="font-semibold text-ink">
                          {voice.state === "connecting" && "Connecting microphone..."}
                          {voice.state === "listening" &&
                            (voice.transportMode === "http"
                              ? "Recording — tap Send voice when done"
                              : "Listening — speak naturally")}
                          {voice.state === "processing" && "Understanding your message..."}
                          {voice.state === "speaking" && "Dellivery is speaking..."}
                          {voice.state === "permission_denied" && "Microphone permission denied"}
                          {voice.state === "error" && "Voice connection issue"}
                          {voice.state === "ended" && "Voice session ended"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => voice.stopSession("inactive")}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-soft hover:bg-ivory-raised hover:text-ink"
                      >
                        <X className="h-3.5 w-3.5" />
                        Switch to text
                      </button>
                    </div>

                    {(voice.partialTranscript || voice.finalTranscript) && (
                      <div className="rounded-lg bg-ivory-raised/90 px-3 py-2 text-xs text-ink">
                        {voice.partialTranscript ? (
                          <span className="italic text-ink-muted">{voice.partialTranscript}</span>
                        ) : (
                          <span>{voice.finalTranscript}</span>
                        )}
                      </div>
                    )}

                    {voice.ttsNotice && (
                      <p className="rounded-lg border border-marigold/40 bg-marigold-soft px-3 py-1.5 text-[11px] text-marigold-dark">
                        {voice.ttsNotice}
                      </p>
                    )}

                    {voice.errorMessage && (
                      <p className="rounded-lg border border-terracotta/30 bg-terracotta-soft px-3 py-1.5 text-[11px] text-terracotta-dark">
                        {voice.errorMessage}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {voice.state === "listening" && (
                        <>
                          {voice.transportMode === "http" ? (
                            <Button size="sm" onClick={voice.sendRecordedUtterance}>
                              <Send className="h-3.5 w-3.5" />
                              Send voice
                            </Button>
                          ) : (
                            <Button size="sm" variant="secondary" onClick={voice.toggleRecording}>
                              <Square className="h-3 w-3" />
                              Pause mic
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={voice.cancelUtterance}>
                            Cancel
                          </Button>
                        </>
                      )}
                      {voice.state === "speaking" && (
                        <Button size="sm" variant="secondary" onClick={voice.interruptAi}>
                          <VolumeX className="h-3.5 w-3.5" />
                          Interrupt AI
                        </Button>
                      )}
                      {(voice.state === "error" || voice.state === "permission_denied" || voice.state === "ended") && (
                        <Button size="sm" onClick={() => void voice.startSession()}>
                          <Mic className="h-3.5 w-3.5" />
                          {voice.state === "ended" && voice.transportMode === "http"
                            ? "Speak again"
                            : "Retry voice"}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => voice.stopSession("ended")}>
                        End voice
                      </Button>
                    </div>
                    <p className="text-[10px] text-ink-muted">
                      Interactive browser voice (Saaras v4 · Sarvam 105B · Bulbul v4 Flash). Raw audio is never stored.
                    </p>
                  </div>
                )}

                {/* Sticky Message Composer */}
                {!isTerminal && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSend(draft);
                    }}
                    className="flex items-center gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (voiceOpen) {
                          voice.stopSession("inactive");
                        } else {
                          void voice.startSession();
                        }
                      }}
                      aria-label={voiceOpen ? "Stop voice chat" : "Start voice chat"}
                      title={voiceOpen ? "Stop voice chat" : "Start voice chat (EN / Hinglish / HI / TA)"}
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition ${
                        voiceOpen
                          ? "border-terracotta bg-terracotta text-ivory shadow-sm hover:bg-terracotta-dark"
                          : "border-border-strong bg-ivory-raised text-ink hover:border-jade hover:bg-jade-soft hover:text-jade-dark"
                      }`}
                    >
                      {voiceOpen ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                    </button>
                    <input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder={
                        isEscalated
                          ? "Add a note for our support specialist..."
                          : "Type your message in English, Hinglish, Hindi or Tamil..."
                      }
                      maxLength={1000}
                      disabled={sending}
                      aria-label="Message input"
                      className="flex-1 rounded-full border border-border-strong bg-ivory-raised px-4 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-jade focus:outline-none focus:ring-2 focus:ring-jade/20 disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={sending || !draft.trim()}
                      aria-label="Send message"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-jade text-ivory shadow-sm transition hover:bg-jade-dark disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </CustomerLayout>
  );
}
