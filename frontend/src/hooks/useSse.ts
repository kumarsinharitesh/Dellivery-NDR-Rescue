import { useEffect, useRef, useState } from "react";

const EVENT_NAMES = [
  "conversation.started",
  "conversation.updated",
  "conversation.opted_out",
  "conversation.customer_message",
  "conversation.operator_message",
  "takeover.started",
  "takeover.needed",
  "takeover.ended",
];

export type LiveFeedMode = "sse" | "polling" | "reconnecting";

const POLL_FALLBACK_INTERVAL_MS = 12_000;

/**
 * Connects to Ops SSE push stream on persistent Node hosts.
 * On stateless serverless deployments (e.g., Vercel Functions) where long-lived
 * EventSource streams drop, automatically switches to honest 12s polling refresh
 * instead of stalling or claiming "Live SSE".
 */
export function useSse(url: string | null, onEvent?: (eventName: string, payload: unknown) => void) {
  const [connected, setConnected] = useState(false);
  const [mode, setMode] = useState<LiveFeedMode>("reconnecting");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const retryRef = useRef(0);
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    if (!url) {
      setConnected(false);
      setMode("reconnecting");
      return;
    }

    let cancelled = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const startPollingFallback = () => {
      if (pollTimer || cancelled) return;
      setMode("polling");
      pollTimer = setInterval(() => {
        if (cancelled) return;
        setLastEventAt(new Date().toISOString());
        callbackRef.current?.("poll.refresh", { source: "polling" });
      }, POLL_FALLBACK_INTERVAL_MS);
    };

    const stopPollingFallback = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connect = () => {
      if (cancelled) return;
      source = new EventSource(url);

      source.addEventListener("connected", () => {
        retryRef.current = 0;
        stopPollingFallback();
        setConnected(true);
        setMode("sse");
      });

      for (const name of EVENT_NAMES) {
        source.addEventListener(name, (ev) => {
          setLastEventAt(new Date().toISOString());
          try {
            const parsed = JSON.parse((ev as MessageEvent).data);
            callbackRef.current?.(name, parsed);
          } catch {
            callbackRef.current?.(name, null);
          }
        });
      }

      source.onerror = () => {
        setConnected(false);
        source?.close();
        if (!cancelled) {
          retryRef.current += 1;
          if (retryRef.current >= 2) {
            startPollingFallback();
          } else {
            setMode("reconnecting");
          }
          const wait = Math.min(30_000, 1_500 * Math.pow(2, retryRef.current - 1));
          retryTimer = setTimeout(connect, wait);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      stopPollingFallback();
      source?.close();
      setConnected(false);
    };
  }, [url]);

  return { connected, mode, lastEventAt };
}
