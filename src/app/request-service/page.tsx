"use client";

import { useEffect, useState } from "react";

type Service = { id: number; name: string };

const empty = { customerName: "", mobile: "", city: "", serviceId: "", description: "" };

export default function RequestServicePage() {
  const [services, setServices] = useState<Service[]>([]);
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/services")
      .then((r) => r.json())
      .then((d) => setServices(d.services ?? []))
      .catch(() => setMessage({ kind: "error", text: "Could not load services." }));
  }, []);

  const set = (k: keyof typeof empty) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrors({});
    setMessage(null);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (res.status === 201) {
        setMessage({ kind: "ok", text: "Thank you! Your enquiry has been received. Service providers will contact you soon." });
        setForm(empty);
      } else if (res.status === 400 && data.fieldErrors) {
        setErrors(data.fieldErrors);
      } else {
        setMessage({ kind: "error", text: data.error ?? "Something went wrong." });
      }
    } catch {
      setMessage({ kind: "error", text: "Network error. Please try again." });
    } finally {
      setSubmitting(false);
    }
  }

  const input = "w-full rounded border border-gray-300 px-3 py-2 text-black";
  const err = (k: string) => errors[k] && <p className="mt-1 text-sm text-red-600">{errors[k]}</p>;

  return (
    <main className="mx-auto max-w-lg p-6">
      <h1 className="mb-1 text-2xl font-bold">Request a Service</h1>
      <p className="mb-6 text-sm text-gray-600">Tell us what you need and we will connect you with providers.</p>

      {message && (
        <div
          className={`mb-4 rounded p-3 text-sm ${
            message.kind === "ok" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"
          }`}
        >
          {message.text}
        </div>
      )}

      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div>
          <label className="mb-1 block text-sm font-medium">Customer Name</label>
          <input className={input} value={form.customerName} onChange={set("customerName")} />
          {err("customerName")}
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Mobile Number</label>
          <input className={input} value={form.mobile} onChange={set("mobile")} inputMode="tel" placeholder="9999999999" />
          {err("mobile")}
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">City</label>
          <input className={input} value={form.city} onChange={set("city")} />
          {err("city")}
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Service Type</label>
          <select className={input} value={form.serviceId} onChange={set("serviceId")}>
            <option value="">Select a service</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          {err("serviceId")}
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Description of the Requirement</label>
          <textarea className={input} rows={4} value={form.description} onChange={set("description")} />
          {err("description")}
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded bg-blue-600 px-4 py-2 font-medium text-white disabled:opacity-50"
        >
          {submitting ? "Submitting..." : "Submit"}
        </button>
      </form>
    </main>
  );
}