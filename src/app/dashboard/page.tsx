"use client";

import { useEffect, useState } from "react";
import ProviderSection, { type ProviderSummary } from "./ProviderSection";

type Service = { id: number; name: string };

export default function DashboardPage() {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [period, setPeriod] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  // Bumping this refetches everything (Step 6 will bump it on live updates)
  const [version, setVersion] = useState(0);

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

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Provider Dashboard</h1>
        <div className="flex items-center gap-3 text-sm text-gray-500">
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