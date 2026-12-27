import type { ReactNode } from "react";
import { Lock, PackageCheck } from "lucide-react";

export function CustomerLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#F3EEE3] text-ink">
      <header className="sticky top-0 z-30 border-b border-border-warm/90 bg-ivory-raised/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-ivory shadow-sm">
              <PackageCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <p className="text-sm font-bold leading-none tracking-tight text-ink">Dellivery</p>
              <p className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-jade" />
                Delivery Concierge · Online
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-jade/25 bg-jade-soft px-2.5 py-1 text-[11px] font-medium text-jade-dark">
            <Lock className="h-3 w-3" />
            Encrypted
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-3 py-4 sm:px-4 sm:py-5">
        {children}
      </main>

      <footer className="border-t border-border-warm/80 bg-ivory-raised/60 py-2.5 text-center text-[11px] text-ink-muted">
        Reply <span className="rounded bg-ivory-sunken px-1.5 py-0.5 font-mono font-semibold text-ink">STOP</span>{" "}
        anytime to opt out of delivery messages.
      </footer>
    </div>
  );
}
