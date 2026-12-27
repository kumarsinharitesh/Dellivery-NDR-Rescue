import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Hash,
  Headset,
  LayoutDashboard,
  Lock,
  MessageCircle,
  PackageCheck,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useHealth } from "../hooks/useHealth";
import { apiClient, ApiClientError } from "../services/api";

function extractFullLinkToken(raw: string): string | null {
  const match = raw.trim().match(/\/chat\/([^/?#]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function HomePage() {
  const { health, loading, error } = useHealth();
  const navigate = useNavigate();
  const [tokenInput, setTokenInput] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);

  const [demoReason, setDemoReason] = useState("CUSTOMER_NOT_REACHABLE");
  const [demoLang, setDemoLang] = useState("en");
  const [startingDemo, setStartingDemo] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  const handleTrackToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = tokenInput.trim();
    if (!raw) {
      setLookupError("Enter your token number (e.g. DLV-7K4M-9P2X) to open your order chat.");
      return;
    }

    // Backwards compatibility if a customer pastes a full /chat/<jwt> URL
    const embeddedJwt = extractFullLinkToken(raw);
    if (embeddedJwt) {
      navigate(`/chat/${encodeURIComponent(embeddedJwt)}`);
      return;
    }
    if (raw.split(".").length === 3 && raw.length > 60) {
      navigate(`/chat/${encodeURIComponent(raw)}`);
      return;
    }

    setLookingUp(true);
    setLookupError(null);
    try {
      const res = await apiClient.lookupConversationByToken(raw);
      navigate(`/chat/${encodeURIComponent(res.customerToken)}`);
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 404 || err.status === 400)) {
        setLookupError(err.message);
      } else {
        setLookupError("Unable to verify that token right now. Please try again.");
      }
    } finally {
      setLookingUp(false);
    }
  };

  const handleStartDemo = async () => {
    setStartingDemo(true);
    setDemoError(null);
    try {
      const res = await apiClient.createDemoConversation({
        reasonCode: demoReason,
        language: demoLang,
      });
      navigate(`/chat/${res.customerToken}`);
    } catch (err) {
      setDemoError(
        err instanceof Error ? err.message : "Could not launch demo chat. Check backend status.",
      );
    } finally {
      setStartingDemo(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-ivory text-ink">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/95 text-ivory backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-jade text-ivory shadow-sm">
              <PackageCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold leading-none tracking-tight text-ivory">Dellivery</p>
              <p className="mt-0.5 text-[11px] text-ivory/65">Last mile, made personal.</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] text-ivory/80 sm:inline-flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health?.database.connected ? "bg-[#4FD1B8]" : "bg-marigold"
                }`}
              />
              {loading
                ? "Checking..."
                : error
                  ? "Offline"
                  : health?.database.connected
                    ? `Live · ${health.database.latencyMs}ms`
                    : "Degraded"}
            </span>
            <Link
              to="/ops"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-ivory transition hover:bg-white/20"
            >
              Operations Desk
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Bold Customer Hero Section */}
      <section className="relative overflow-hidden bg-ink text-ivory">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            background:
              "radial-gradient(60% 70% at 85% 20%, #2D766B 0%, transparent 70%), radial-gradient(40% 50% at 10% 90%, #E8B45B 0%, transparent 70%)",
          }}
        />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-12 lg:py-20">
          {/* Left Copy + Primary Token Lookup */}
          <div className="space-y-6 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#4FD1B8]/30 bg-jade/25 px-3 py-1 text-xs font-medium text-[#D6F5EE]">
              <Lock className="h-3 w-3" />
              Secure · Multilingual · Instant Delivery Help
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl font-bold leading-tight tracking-tight text-ivory sm:text-5xl">
                Missed a delivery?{" "}
                <span className="text-marigold">Fix it in 30 seconds.</span>
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-ivory/80 sm:text-base">
                Pick a new time slot, update your address privately, or switch to online payment —
                in your own language. Save your token number to return and track updates anytime.
              </p>
            </div>

            {/* Language Chips */}
            <div className="flex flex-wrap gap-2 text-xs">
              {["English", "Hinglish", "हिन्दी", "தமிழ்"].map((lang) => (
                <span
                  key={lang}
                  className="rounded-full border border-white/15 bg-white/10 px-3 py-1 font-medium text-ivory/90"
                >
                  {lang}
                </span>
              ))}
            </div>

            {/* PRIMARY CTA: Track Your Order Chat with Short Token Number */}
            <div className="rounded-2xl border border-white/15 bg-ivory-raised p-4 text-ink shadow-xl sm:p-5">
              <div className="mb-3 flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-jade-soft text-jade-dark">
                  <Hash className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-bold text-ink">Track your order chat</p>
                  <p className="text-[11px] text-ink-muted">
                    Enter your token number to view replies and live delivery status
                  </p>
                </div>
              </div>
              <form onSubmit={(e) => void handleTrackToken(e)} className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  type="text"
                  value={tokenInput}
                  onChange={(e) => {
                    setTokenInput(e.target.value);
                    if (lookupError) setLookupError(null);
                  }}
                  placeholder="e.g. DLV-7K4M-9P2X"
                  aria-label="Order chat token number"
                  className="flex-1 rounded-xl border border-border-strong bg-ivory px-4 py-3 font-mono text-sm font-semibold tracking-wider text-ink placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-ink-muted focus:border-jade focus:outline-none focus:ring-2 focus:ring-jade/25"
                />
                <button
                  type="submit"
                  disabled={lookingUp}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-jade px-5 py-3 text-sm font-semibold text-ivory shadow-sm transition hover:bg-jade-dark disabled:opacity-60"
                >
                  {lookingUp ? "Finding..." : "Open My Chat"}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
              {lookupError && (
                <p className="mt-2.5 rounded-lg bg-terracotta-soft px-3 py-2 text-xs font-medium text-terracotta-dark">
                  {lookupError}
                </p>
              )}
            </div>
          </div>

          {/* Right Live Interactive Preview Card (visual hook!) */}
          <div className="lg:col-span-5">
            <div className="mx-auto max-w-sm rounded-3xl border border-white/15 bg-ivory-raised p-4 text-ink shadow-2xl">
              <div className="flex items-center justify-between border-b border-border-warm pb-3">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-xs font-bold text-ivory">
                    D
                  </div>
                  <div>
                    <p className="text-xs font-bold text-ink">Dellivery Assistant</p>
                    <p className="flex items-center gap-1 text-[10px] text-jade-dark">
                      <span className="h-1.5 w-1.5 rounded-full bg-jade" /> Replies in under 1 sec
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-jade-soft px-2 py-0.5 font-mono text-[10px] font-bold text-jade-dark">
                  DLV-7K4M-9P2X
                </span>
              </div>

              <div className="space-y-2.5 py-4 text-xs">
                <div className="flex justify-end">
                  <div className="rounded-2xl rounded-br-sm bg-ink px-3.5 py-2 text-ivory">
                    मुझे मेरी डिलीवरी कल शाम को चाहिए
                  </div>
                </div>
                <div className="flex justify-start">
                  <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-border-warm bg-[#F8F5EE] px-3.5 py-2 text-ink">
                    बिल्कुल! कल शाम <strong>5 PM – 8 PM</strong> स्लॉट नोट कर लिया है। क्या पुष्टि करूँ?
                  </div>
                </div>
                <div className="flex gap-2 pl-1">
                  <span className="rounded-lg bg-jade px-3 py-1 text-[11px] font-semibold text-ivory">
                    Confirm Slot
                  </span>
                  <span className="rounded-lg border border-border-strong bg-ivory px-3 py-1 text-[11px] font-medium text-ink-soft">
                    Change Time
                  </span>
                </div>
                <div className="rounded-xl border border-marigold/45 bg-marigold-soft px-3 py-2 text-[10px] text-marigold-dark">
                  <strong>Save Token:</strong> Use <span className="font-mono font-bold">DLV-7K4M-9P2X</span> on the homepage anytime to track your order.
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Body */}
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-10 px-4 py-10 sm:px-6 sm:py-14">
        {/* 3-Step Visual Journey */}
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            {
              step: "01",
              title: "Instant alert",
              desc: "Missed COD delivery? Jump straight into chat without waiting on phone queues.",
              Icon: Clock,
            },
            {
              step: "02",
              title: "Your language, your slot",
              desc: "Reschedule, securely update your address, or speak with a specialist anytime.",
              Icon: MessageCircle,
            },
            {
              step: "03",
              title: "Track with a token",
              desc: "Note your short DLV token number and reopen your exact chat anytime.",
              Icon: Hash,
            },
          ].map(({ step, title, desc, Icon }) => (
            <div
              key={step}
              className="flex items-start gap-3.5 rounded-2xl border border-border-warm bg-ivory-raised p-5 shadow-xs"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-jade-soft text-jade-dark">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-jade">
                  Step {step}
                </p>
                <h2 className="mt-0.5 text-sm font-bold text-ink">{title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">{desc}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Equal-Height Action Cards */}
        <div className="grid items-stretch gap-5 md:grid-cols-2">
          {/* Card 1: Instant Live Demo Chat */}
          <div className="flex flex-col justify-between gap-5 rounded-2xl border border-border-strong bg-ivory-raised p-6 shadow-sm">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-jade text-ivory">
                  <Sparkles className="h-5 w-5" />
                </div>
                <span className="rounded-full bg-jade-soft px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-jade-dark">
                  Interactive Demo
                </span>
              </div>
              <h2 className="text-lg font-bold text-ink">Try Live Delivery Chat</h2>
              <p className="text-sm leading-relaxed text-ink-muted">
                Test the Sarvam 105B concierge instantly with a synthetic order — receive your own
                trackable token number at the end.
              </p>
            </div>

            <div className="space-y-3 rounded-xl border border-border-warm bg-ivory p-3.5">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <select
                  aria-label="Demo NDR reason"
                  value={demoReason}
                  onChange={(e) => setDemoReason(e.target.value)}
                  className="w-full rounded-lg border border-border-strong bg-ivory-raised px-3 py-2 text-xs font-medium text-ink focus:border-jade focus:outline-none"
                >
                  <option value="CUSTOMER_NOT_REACHABLE">Not Reachable</option>
                  <option value="ADDRESS_ISSUE">Address Issue</option>
                  <option value="FUTURE_DELIVERY_REQUESTED">Future Delivery</option>
                  <option value="CUSTOMER_REFUSED">Customer Refused</option>
                  <option value="COD_NOT_READY">COD Not Ready</option>
                </select>
                <select
                  aria-label="Demo language"
                  value={demoLang}
                  onChange={(e) => setDemoLang(e.target.value)}
                  className="w-full rounded-lg border border-border-strong bg-ivory-raised px-3 py-2 text-xs font-medium text-ink focus:border-jade focus:outline-none"
                >
                  <option value="en">English</option>
                  <option value="hinglish">Hinglish</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                  <option value="ta">தமிழ் (Tamil)</option>
                </select>
              </div>
              <button
                type="button"
                disabled={startingDemo}
                onClick={() => void handleStartDemo()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-jade px-4 py-2.5 text-sm font-semibold text-ivory shadow-sm transition hover:bg-jade-dark disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4" />
                {startingDemo ? "Starting live demo chat..." : "Start Live Demo Chat"}
                <ArrowRight className="h-4 w-4" />
              </button>
              {demoError && <p className="text-xs text-terracotta-dark">{demoError}</p>}
            </div>
          </div>

          {/* Card 2: Operations Console */}
          <div className="flex flex-col justify-between gap-5 rounded-2xl border border-border-warm bg-ivory-raised p-6 shadow-sm">
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-ivory">
                <LayoutDashboard className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-bold text-ink">Operations Console</h2>
              <p className="text-sm leading-relaxed text-ink-muted">
                Built for Dellivery&apos;s Gurugram NDR desk: monitor live shipments, inspect
                Sarvam 105B transcripts, take over escalated chats, manage voice compliance, and
                track RTO metrics.
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs text-ink-soft">
                <span className="inline-flex items-center gap-1.5">
                  <Headset className="h-3.5 w-3.5 text-jade" /> Live Human Takeover
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-jade" /> RBAC Protected
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-jade" /> Idempotent TMS
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-jade" /> Real-time SSE Feed
                </span>
              </div>
            </div>

            <Link
              to="/ops"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-ivory px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-ink hover:bg-ink hover:text-ivory"
            >
              Open Operations Console
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </main>

      {/* Clean Trust Footer */}
      <footer className="border-t border-border-warm bg-ivory-raised">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-ink-muted sm:px-6">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-jade" /> AES-256 encrypted addresses
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-jade" /> Zero spam · Reply STOP anytime
            </span>
          </div>
          <p className="font-medium text-ink-soft">Dellivery — Last mile, made personal.</p>
        </div>
      </footer>
    </div>
  );
}
