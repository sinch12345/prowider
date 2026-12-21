"use client";

import { useEffect, useState } from "react";

export type ProviderSummary = {
  id: number;
  name: string;
  isActive: boolean;
  subscriptionStatus: string;
  services: string[];
  monthlyQuota: number;
  quotaUsed: number;
  remainingQuota: number;
  totalReceived: number;
};

type LeadRow = {
  assignmentId: number;
  leadId: number;
  customerName: string;
  mobile: string;
  city: string;
  service: string;
  description: string;
  receivedAt: string;
};

type LeadsResponse = {
  page: number;
  total: number;
  totalPages: number;
  leads: LeadRow[];
};

const PAGE_SIZE = 5;

export default function ProviderSection({
  provider,
  services,
  version,
}: {
  provider: ProviderSummary;
  services: { id: number; name: string }[];
  version: number;
}) {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LeadsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // Debounce the search box; a new search always starts at page 1
  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // Load leads whenever the query changes or the parent bumps `version`
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (debounced) params.set("search", debounced);
    if (serviceId) params.set("serviceId", serviceId);

    setLoading(true);
    fetch(`/api/providers/${provider.id}/leads?${params}`, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error("bad response");
        return r.json();
      })
      .then((d: LeadsResponse) => {
        if (cancelled) return;
        setData(d);
        setError(false);
      })
      .catch(() => !cancelled && setError(true))
      .finally(() => !cancelled && setLoading(false));

    return () => {
      cancelled = true;
    };
  }, [provider.id, page, debounced, serviceId, version]);

  const field = "rounded border border-gray-300 px-2 py-1 text-sm text-black";

  return (
    <section className="rounded-lg border border-gray-300 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">
            {provider.name}
            {!provider.isActive && (
              <span className="ml-2 rounded bg-red-100 px-2 py-0.5 text-xs text-red-700">Inactive</span>
            )}
          </h2>
          <p className="text-sm text-gray-500">Services: {provider.services.join(", ")}</p>
        </div>
        <span className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
          Subscription: {provider.subscriptionStatus}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-3 text-center">
        <div className="rounded bg-blue-50 p-2 text-blue-900">
          <div className="text-xl font-bold">{provider.monthlyQuota}</div>
          <div className="text-xs">Monthly quota</div>
        </div>
        <div className="rounded bg-green-50 p-2 text-green-900">
          <div className="text-xl font-bold">{provider.totalReceived}</div>
          <div className="text-xs">Total leads received</div>
        </div>
        <div
          className={`rounded p-2 ${
            provider.remainingQuota === 0 ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"
          }`}
        >
          <div className="text-xl font-bold">{provider.remainingQuota}</div>
          <div className="text-xs">Remaining quota</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <input
          className={`${field} min-w-48 flex-1`}
          placeholder="Search name, mobile, city, description"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={field}
          value={serviceId}
          onChange={(e) => {
            setServiceId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All services</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-gray-300 text-xs uppercase text-gray-500">
              <th className="py-2 pr-3">Customer</th>
              <th className="pr-3">Mobile</th>
              <th className="pr-3">City</th>
              <th className="pr-3">Service</th>
              <th className="pr-3">Description</th>
              <th>Received</th>
            </tr>
          </thead>
          <tbody className={loading ? "opacity-50" : ""}>
            {data?.leads.map((l) => (
              <tr key={l.assignmentId} className="border-b border-gray-200 align-top">
                <td className="py-2 pr-3">{l.customerName}</td>
                <td className="pr-3">{l.mobile}</td>
                <td className="pr-3">{l.city}</td>
                <td className="pr-3">{l.service}</td>
                <td className="max-w-xs pr-3">{l.description}</td>
                <td className="whitespace-nowrap">{new Date(l.receivedAt).toLocaleString()}</td>
              </tr>
            ))}
            {data && data.leads.length === 0 && (
              <tr>
                <td colSpan={6} className="py-4 text-center text-gray-500">
                  No leads found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {error && <p className="py-2 text-sm text-red-600">Could not load leads.</p>}
      </div>

      {data && (
        <div className="mt-2 flex items-center justify-between text-sm">
          <span className="text-gray-500">{data.total} lead(s)</span>
          <div className="flex items-center gap-2">
            <button
              className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Prev
            </button>
            <span>
              Page {data.page} of {data.totalPages}
            </span>
            <button
              className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
}