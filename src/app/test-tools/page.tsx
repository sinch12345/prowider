"use client";

import { useCallback, useEffect, useState } from "react";
import { useLiveUpdates } from "@/lib/useLiveUpdates";

type ProviderRow = {
  id: number;
  name: string;
  isActive: boolean;
  subscriptionStatus: string;
  monthlyQuota: number;
  quotaUsed: number;
  remaining: number;
  totalReceived: number;
};

type Overview = {
  period: string;
  providers: ProviderRow[];
  leadCounts: Record<string, number>;
  pendingLeads: {
    id: number;
    customerName: string;
    mobile: string;
    service: string;
    reason: string | null;
    createdAt: string;
  }[];
  notifications: {
    counts: Record<string, number>;
    simulateFailure: boolean;
    failed: { assignmentId: number; leadId: number; provider: string; attempts: number; error: string | null }[];
  };
  webhookLogs: { id: number; eventId: string | null; outcome: string; detail: string | null; createdAt: string }[];
  payments: {
    id: string;
    provider: string;
    status: string;
    amountPaise: number;
    gatewayOrderId: string;
    failureReason: string | null;
    createdAt: string;
  }[];
};

type Result = { title: string; status: number; ms: number; data: unknown };

const STORAGE_KEY = "prowider-test-key";
const btn = "rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50";
const btnAlt = "rounded bg-gray-700 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50";
const btnDanger = "rounded bg-red-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50";
const btnSmall = "rounded border border-gray-300 px-2 py-0.5 text-xs disabled:opacity-50";
const card = "rounded-lg border border-gray-300 p-4";

async function api(key: string, path: string, method: "GET" | "POST", body?: unknown) {
  try {
    const res = await fetch(path, {
      method,
      headers: { "x-admin-key": key, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const data: unknown = await res.json().catch(() => ({}));
    return { status: res.status, data };
  } catch {
    return { status: 0, data: { error: "Network error" } };
  }
}

export default function TestToolsPage() {
  const [keyInput, setKeyInput] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [authError, setAuthError] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [payProvider, setPayProvider] = useState(1);

  const load = useCallback(async (k: string): Promise<boolean> => {
    const r = await api(k, "/api/admin/overview", "GET");
    if (r.status === 200) {
      setOverview(r.data as Overview);
      setAuthError("");
      return true;
    }
    if (r.status === 401) {
      sessionStorage.removeItem(STORAGE_KEY);
      setKey(null);
      setAuthError("Wrong key.");
    } else {
      setAuthError("Could not reach the server.");
    }
    return false;
  }, []);

  // Restore the key for this browser tab only
  useEffect(() => {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (saved) load(saved).then((ok) => ok && setKey(saved));
  }, [load]);

  // Refresh the tables when the database changes
  useLiveUpdates(() => {
    if (key) load(key);
  });

  async function login(e: React.FormEvent) {
    e.preventDefault();
    const k = keyInput.trim();
    if (!k) return;
    if (await load(k)) {
      sessionStorage.setItem(STORAGE_KEY, k);
      setKey(k);
      setKeyInput("");
    }
  }

  async function run(title: string, path: string, body?: unknown) {
    if (!key || busy) return;
    setBusy(title);
    const t0 = Date.now();
    const r = await api(key, path, "POST", body);
    setResult({ title, status: r.status, ms: Date.now() - t0, data: r.data });
    await load(key);
    setBusy(null);
  }

  function logout() {
    sessionStorage.removeItem(STORAGE_KEY);
    setKey(null);
    setOverview(null);
    setResult(null);
  }

  // ---------- Locked ----------
  if (!key) {
    return (
      <main className="mx-auto max-w-md p-6">
        <h1 className="mb-1 text-2xl font-bold">Test Tools</h1>
        <p className="mb-4 text-sm text-gray-600">
          Protected area. Enter the test tools key. Every action is checked again on the server.
        </p>
        <form onSubmit={login} className="space-y-3">
          <input
            type="password"
            className="w-full rounded border border-gray-300 px-3 py-2 text-black"
            placeholder="Test tools key"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
          />
          {authError && <p className="text-sm text-red-600">{authError}</p>}
          <button className={btn} type="submit">
            Unlock
          </button>
        </form>
      </main>
    );
  }

  // ---------- Unlocked ----------
  const disabled = !!busy;
  const summary = (result?.data as { summary?: string } | null)?.summary;
  const o = overview;

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Test Tools</h1>
        <div className="flex items-center gap-3 text-sm text-gray-500">
          {busy && <span className="text-blue-600">Running: {busy}...</span>}
          {o && <span>Quota month: {o.period}</span>}
          <button className={btnSmall} onClick={logout}>
            Lock
          </button>
        </div>
      </div>

      {/* Leads */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Leads</h2>
        <div className="flex flex-wrap gap-2">
          <button className={btn} disabled={disabled} onClick={() => run("Generate 1 lead", "/api/admin/generate-leads", { count: 1 })}>
            Generate test lead
          </button>
          <button className={btn} disabled={disabled} onClick={() => run("Generate 10 simultaneous leads", "/api/admin/generate-leads", { count: 10 })}>
            Generate 10 simultaneously
          </button>
          <button className={btn} disabled={disabled} onClick={() => run("Generate 20 simultaneous leads", "/api/admin/generate-leads", { count: 20 })}>
            Generate 20 simultaneously
          </button>
          <button className={btnAlt} disabled={disabled} onClick={() => run("5 identical enquiries at once", "/api/admin/generate-leads", { count: 5, mode: "duplicates" })}>
            Duplicate burst (5 identical)
          </button>
        </div>
      </section>

      {/* Payments */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Subscription and payment webhooks</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="rounded border border-gray-300 px-2 py-1.5 text-sm text-black"
            value={payProvider}
            onChange={(e) => setPayProvider(Number(e.target.value))}
          >
            {(o?.providers ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {(
            [
              ["success", "Simulate successful payment", btn],
              ["failed", "Simulate failed payment", btn],
              ["duplicate", "Trigger duplicate webhooks", btnAlt],
              ["invalid_signature", "Test invalid signature", btnAlt],
            ] as const
          ).map(([scenario, label, cls]) => (
            <button
              key={scenario}
              className={cls}
              disabled={disabled}
              onClick={() => run(`${label} (Provider ${payProvider})`, "/api/admin/payments", { providerId: payProvider, scenario })}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Retry + notifications */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Retry and notifications</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button className={btn} disabled={disabled} onClick={() => run("Retry pending allocations", "/api/admin/retry", { target: "allocations" })}>
            Retry pending allocations
          </button>
          <button className={btn} disabled={disabled} onClick={() => run("Retry failed notifications", "/api/admin/retry", { target: "notifications" })}>
            Retry failed notifications
          </button>
          <button className={btn} disabled={disabled} onClick={() => run("Retry everything", "/api/admin/retry", { target: "all" })}>
            Retry all
          </button>
          <button
            className={btnAlt}
            disabled={disabled || !o}
            onClick={() =>
              run(
                o?.notifications.simulateFailure ? "Turn email failure OFF" : "Turn email failure ON",
                "/api/admin/notifications/simulate",
                { enabled: !o?.notifications.simulateFailure }
              )
            }
          >
            Email failure simulation: {o?.notifications.simulateFailure ? "ON (click to turn off)" : "off (click to turn on)"}
          </button>
          <button
            className={btnDanger}
            disabled={disabled}
            onClick={() => {
              if (window.confirm("Delete ALL leads, payments and logs, and reset all quotas?")) {
                run("Reset all test data", "/api/admin/reset", { confirm: "RESET" });
              }
            }}
          >
            Reset all test data
          </button>
        </div>
      </section>

      {/* Result */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Result</h2>
        {!result && <p className="text-sm text-gray-500">Run an action above to see the result here.</p>}
        {result && (
          <div className="space-y-2">
            <p className="text-sm">
              <span className="font-medium">{result.title}</span>{" "}
              <span className={result.status >= 200 && result.status < 300 ? "text-green-700" : "text-red-700"}>
                HTTP {result.status}
              </span>{" "}
              <span className="text-gray-500">({result.ms} ms)</span>
            </p>
            {summary && <p className="rounded bg-blue-50 p-2 text-sm font-medium text-blue-900">{summary}</p>}
            <pre className="max-h-80 overflow-auto rounded bg-gray-900 p-3 text-xs text-gray-100">
              {JSON.stringify(result.data, null, 2)}
            </pre>
          </div>
        )}
      </section>

      {/* Provider quotas */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Provider quotas</h2>
        {o && (
          <p className="mb-2 text-xs text-gray-500">
            Leads: {o.leadCounts.ASSIGNED} assigned, {o.leadCounts.PENDING_ALLOCATION} pending allocation
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-xs uppercase text-gray-500">
                <th className="py-2 pr-3">Provider</th>
                <th className="pr-3">Active</th>
                <th className="pr-3">Subscription</th>
                <th className="pr-3">Used / Quota</th>
                <th className="pr-3">Remaining</th>
                <th className="pr-3">Total received</th>
                <th>Controls</th>
              </tr>
            </thead>
            <tbody>
              {(o?.providers ?? []).map((p) => (
                <tr key={p.id} className="border-b border-gray-200">
                  <td className="py-2 pr-3 font-medium">{p.name}</td>
                  <td className="pr-3">{p.isActive ? "Yes" : <span className="text-red-600">No</span>}</td>
                  <td className="pr-3">{p.subscriptionStatus}</td>
                  <td className="pr-3">
                    {p.quotaUsed} / {p.monthlyQuota}
                  </td>
                  <td className={`pr-3 ${p.remaining === 0 ? "font-bold text-red-600" : ""}`}>{p.remaining}</td>
                  <td className="pr-3">{p.totalReceived}</td>
                  <td className="space-x-1 whitespace-nowrap">
                    <button
                      className={btnSmall}
                      disabled={disabled}
                      onClick={() => run(`${p.isActive ? "Deactivate" : "Activate"} ${p.name}`, "/api/admin/provider", { providerId: p.id, isActive: !p.isActive })}
                    >
                      {p.isActive ? "Deactivate" : "Activate"}
                    </button>
                    <button
                      className={btnSmall}
                      disabled={disabled}
                      onClick={() => run(`Exhaust quota of ${p.name}`, "/api/admin/provider", { providerId: p.id, quotaUsed: p.monthlyQuota })}
                    >
                      Exhaust quota
                    </button>
                    <button
                      className={btnSmall}
                      disabled={disabled}
                      onClick={() => run(`Reset quota of ${p.name}`, "/api/admin/provider", { providerId: p.id, quotaUsed: 0 })}
                    >
                      Reset quota
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending allocations */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Pending lead allocations ({o?.pendingLeads.length ?? 0})</h2>
        {o && o.pendingLeads.length === 0 && <p className="text-sm text-gray-500">None.</p>}
        {o && o.pendingLeads.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-300 text-xs uppercase text-gray-500">
                  <th className="py-2 pr-3">Lead</th>
                  <th className="pr-3">Customer</th>
                  <th className="pr-3">Mobile</th>
                  <th className="pr-3">Service</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {o.pendingLeads.map((l) => (
                  <tr key={l.id} className="border-b border-gray-200 align-top">
                    <td className="py-2 pr-3">#{l.id}</td>
                    <td className="pr-3">{l.customerName}</td>
                    <td className="pr-3">{l.mobile}</td>
                    <td className="pr-3">{l.service}</td>
                    <td className="text-red-700">{l.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Notifications */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Notifications</h2>
        {o && (
          <p className="mb-2 text-sm">
            Sent {o.notifications.counts.SENT} | Pending {o.notifications.counts.PENDING} | Failed{" "}
            {o.notifications.counts.FAILED}
          </p>
        )}
        {o && o.notifications.failed.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-xs uppercase text-gray-500">
                <th className="py-2 pr-3">Lead</th>
                <th className="pr-3">Provider</th>
                <th className="pr-3">Attempts</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {o.notifications.failed.map((f) => (
                <tr key={f.assignmentId} className="border-b border-gray-200">
                  <td className="py-1 pr-3">#{f.leadId}</td>
                  <td className="pr-3">{f.provider}</td>
                  <td className="pr-3">{f.attempts}</td>
                  <td className="text-red-700">{f.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Payment history */}
      <section className={card}>
        <h2 className="mb-2 font-semibold">Recent payments</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-xs uppercase text-gray-500">
                <th className="py-2 pr-3">Provider</th>
                <th className="pr-3">Order</th>
                <th className="pr-3">Amount</th>
                <th className="pr-3">Status</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {(o?.payments ?? []).map((p) => (
                <tr key={p.id} className="border-b border-gray-200">
                  <td className="py-1 pr-3">{p.provider}</td>
                  <td className="pr-3 font-mono text-xs">{p.gatewayOrderId}</td>
                  <td className="pr-3">Rs {(p.amountPaise / 100).toFixed(2)}</td>
                  <td className="pr-3">{p.status}</td>
                  <td>{p.failureReason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {o && o.payments.length === 0 && <p className="text-sm text-gray-500">No payments yet.</p>}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">Recent webhook calls</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-xs uppercase text-gray-500">
                <th className="py-2 pr-3">Time</th>
                <th className="pr-3">Outcome</th>
                <th className="pr-3">Event</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {(o?.webhookLogs ?? []).map((l) => (
                <tr key={l.id} className="border-b border-gray-200">
                  <td className="py-1 pr-3 whitespace-nowrap">{new Date(l.createdAt).toLocaleTimeString()}</td>
                  <td className="pr-3 font-medium">{l.outcome}</td>
                  <td className="pr-3 font-mono text-xs">{l.eventId}</td>
                  <td>{l.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {o && o.webhookLogs.length === 0 && <p className="text-sm text-gray-500">No webhook calls yet.</p>}
        </div>
      </section>
    </main>
  );
}