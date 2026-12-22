"use client";

import { useEffect, useState } from "react";
import ProviderSection, { type ProviderSummary } from "./ProviderSection";
import { useLiveUpdates } from "@/lib/useLiveUpdates";

type Service = { id: number; name: string };

export default function DashboardPage() {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [period, setPeriod] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);

  // Live updates: any server-side change bumps `version`, which refetches everything
  const live = useLiveUpdates(() => setVersion((v) => v + 1));

  useEffect(() => {
    fetch("/api/services")
      .then((r) => r.json())
      .then((d) => setServices(d.services ?? []))
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/dashboard", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error("bad response");
        return r.json();
      })
      .then((d) => {
        if (cancelled) return;
        setProviders(d.providers);
        setPeriod(d.period);
        setError(false);
        setLoaded(true);
      })
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [version]);

  const badge =
    live === "live"
      ? { text: "Live", cls: "bg-green-100 text-green-800" }
      : live === "polling"
      ? { text: "Live (polling)", cls: "bg-amber-100 text-amber-800" }
      : { text: "Connecting...", cls: "bg-gray-100 text-gray-600" };

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Provider Dashboard</h1>
        <div className="flex items-center gap-3 text-sm text-gray-500">
          <span className={`rounded px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.text}</span>
          {period && <span>Quota month: {period}</span>}
          <button
            className="rounded border border-gray-300 px-2 py-1"
            onClick={() => setVersion((v) => v + 1)}
          >
            Refresh
          </button>
        </div>
      </div>

      {error && <p className="rounded bg-red-100 p-3 text-sm text-red-800">Could not load the dashboard.</p>}
      {!loaded && !error && <p className="text-gray-500">Loading...</p>}

      {providers.map((p) => (
        <ProviderSection key={p.id} provider={p} services={services} version={version} />
      ))}
    </main>
  );
}