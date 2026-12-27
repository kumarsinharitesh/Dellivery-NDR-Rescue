import { useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Building2,
  Hand,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  PhoneCall,
  Radio,
  Settings,
  X,
} from "lucide-react";
import { useOpsAuth } from "../context/OpsAuthContext";
import { useSse } from "../hooks/useSse";
import { Button } from "../components/ui/Button";
import { Field, Input, Select } from "../components/ui/FormControls";
import { Card } from "../components/ui/Surface";
import type { OpsRole } from "../types/api";

const NAV_ITEMS = [
  { to: "/ops", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/ops/ndr", label: "NDR Shipments", icon: Inbox, end: false },
  { to: "/ops/conversations", label: "Conversations", icon: MessageSquareText, end: false },
  { to: "/ops/voice", label: "Voice Calls", icon: PhoneCall, end: false },
  { to: "/ops/handover", label: "Human Takeover", icon: Hand, end: false },
  { to: "/ops/analytics", label: "Analytics", icon: BarChart3, end: false },
  { to: "/ops/brands", label: "Brand Config", icon: Building2, end: false },
  { to: "/ops/settings", label: "Settings", icon: Settings, end: false },
];

export function OpsLayout({
  children,
  onLiveEvent,
}: {
  children: ReactNode;
  onLiveEvent?: (eventName: string, payload: unknown) => void;
}) {
  const { token, user, login, logout } = useOpsAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate("/", { replace: true });
  };
  const [email, setEmail] = useState("ops@dellivery.local");
  const [name, setName] = useState("Fatima");
  const [role, setRole] = useState<OpsRole>("ops_lead");
  const [passcode, setPasscode] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const apiBase = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").replace(/\/+$/, "");
  const sseUrl = token
    ? `${apiBase}/api/v1/ops/stream?access_token=${encodeURIComponent(token)}`
    : null;
  const { connected, mode, lastEventAt } = useSse(sseUrl, onLiveEvent);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      await login(email.trim(), role, name.trim() || undefined, passcode || undefined);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoggingIn(false);
    }
  };

  if (!token || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ivory p-4 text-ink">
        <div className="w-full max-w-md space-y-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-soft transition hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Home
          </Link>
          <Card className="w-full space-y-5 p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-control bg-ink text-base font-bold text-ivory">
              D
            </div>
            <div>
              <h1 className="text-lg font-bold leading-none text-ink">Dellivery NDR Desk</h1>
              <p className="mt-1 text-xs text-ink-muted">Operations Console Sign-In</p>
            </div>
          </div>

          {loginError && (
            <div className="rounded-control border border-terracotta/30 bg-terracotta-soft px-3 py-2 text-xs text-terracotta-dark">
              {loginError}
            </div>
          )}

          <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
            <Field label="Work Email" htmlFor="ops-email">
              <Input
                id="ops-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Display Name" htmlFor="ops-name">
              <Input
                id="ops-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Role" htmlFor="ops-role">
              <Select
                id="ops-role"
                value={role}
                onChange={(e) => setRole(e.target.value as OpsRole)}
                options={[
                  { value: "ops_agent", label: "Ops Agent (Takeover & Chat)" },
                  { value: "ops_lead", label: "Ops Lead (Full Desk & Brands)" },
                  { value: "admin", label: "Admin" },
                ]}
              />
            </Field>
            <Field
              label="Passcode (if configured)"
              htmlFor="ops-pass"
              hint="Required in production via OPS_LOGIN_PASSCODE."
            >
              <Input
                id="ops-pass"
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Optional in local development"
              />
            </Field>
            <Button type="submit" disabled={loggingIn} className="w-full">
              {loggingIn ? "Signing in..." : "Sign in to Operations Desk"}
            </Button>
          </form>
        </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-ivory text-ink">
      {/* Desktop sticky sidebar (never forces scrolling to see nav) */}
      <aside className="hidden w-64 shrink-0 flex-col bg-ink text-ivory lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div className="flex h-16 items-center gap-2.5 border-b border-white/10 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-control bg-jade text-ivory">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold leading-none tracking-tight">Dellivery</p>
            <p className="mt-1 text-[11px] text-ivory/65">Last mile, made personal.</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Operations navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-control px-3 py-2 text-sm font-medium transition ${
                  isActive
                    ? "bg-jade text-ivory"
                    : "text-ivory/75 hover:bg-white/10 hover:text-ivory"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/10 p-4 text-[11px] text-ivory/60">
          <p className="font-semibold text-ivory/85">Dellivery Pilot v1.1</p>
          <p className="mt-0.5">Gurugram NDR Desk · Real-time DB</p>
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="flex w-64 flex-col bg-ink text-ivory shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
              <span className="text-sm font-bold">Dellivery NDR Desk</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
              >
                <X className="h-4 w-4 text-ivory/80" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-control px-3 py-2 text-sm font-medium ${
                      isActive ? "bg-jade text-ivory" : "text-ivory/80 hover:bg-white/10"
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </NavLink>
              ))}
            </nav>
            <div className="border-t border-white/10 p-3">
              <Button variant="ghost" size="sm" onClick={handleLogout} className="w-full justify-start text-ivory/80 hover:text-ivory">
                <LogOut className="h-4 w-4" />
                Sign out ({user.name})
              </Button>
            </div>
          </div>
          <div className="flex-1 bg-ink/40" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border-warm bg-ivory-raised/95 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-control border border-border-warm p-2 text-ink lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink sm:text-base">
                Operations Console
              </p>
              <p className="hidden text-[11px] text-ink-muted sm:block">
                Gurugram NDR Desk · Pilot v1.1
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div
              className="flex items-center gap-1.5 rounded-full border border-border-warm bg-ivory px-2.5 py-1 text-[11px] sm:px-3 sm:text-xs"
              title={lastEventAt ? `Last event: ${lastEventAt}` : "No live events received yet"}
            >
              <Radio
                className={`h-3.5 w-3.5 ${
                  connected
                    ? "text-jade"
                    : mode === "polling"
                      ? "text-ink-soft"
                      : "text-marigold-dark"
                }`}
              />
              <span className="hidden font-medium text-ink-soft sm:inline">
                {connected ? "Live SSE" : mode === "polling" ? "Auto-refresh" : "Reconnecting"}
              </span>
            </div>

            <div className="hidden items-center gap-2 rounded-full border border-border-warm bg-ivory px-3 py-1 text-xs md:flex">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[10px] font-bold text-ivory">
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-[110px] truncate font-semibold text-ink">{user.name}</span>
              <span className="rounded bg-ivory-sunken px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                {user.role.replace("_", " ")}
              </span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-ivory-raised px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-terracotta/50 hover:bg-terracotta-soft hover:text-terracotta-dark"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
