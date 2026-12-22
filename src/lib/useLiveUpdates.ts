"use client";

import { useEffect, useRef, useState } from "react";

export type LiveStatus = "connecting" | "live" | "polling";

/** Calls onChange whenever the server reports a data change. SSE first, polling as fallback. */
export function useLiveUpdates(onChange: () => void): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    let lastSig: string | null = null;
    let es: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let failures = 0;
    let stopped = false;

    // The first signature only sets the baseline; later different ones trigger a refresh
    const handle = (sig: string) => {
      if (lastSig !== null && sig !== lastSig) onChangeRef.current();
      lastSig = sig;
    };

    const startPolling = () => {
      if (pollTimer || stopped) return;
      setStatus("polling");
      const tick = async () => {
        try {
          const r = await fetch("/api/changes", { cache: "no-store" });
          if (r.ok) handle((await r.json()).version);
        } catch {
          /* try again on the next tick */
        }
      };
      tick();
      pollTimer = setInterval(tick, 3000);
    };

    if (typeof EventSource === "undefined") {
      startPolling();
    } else {
      es = new EventSource("/api/stream");
      es.onopen = () => {
        failures = 0;
        setStatus("live");
      };
      es.addEventListener("version", (e) => {
        handle(JSON.parse((e as MessageEvent).data).version);
      });
      es.onerror = () => {
        // The server closes the stream every ~50s and the browser reconnects (onopen resets this)
        failures++;
        if (failures >= 3) {
          es?.close();
          startPolling();
        }
      };
    }

    return () => {
      stopped = true;
      es?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, []);

  return status;
}