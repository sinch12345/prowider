import { NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/adminAuth";
import { signPayload } from "@/lib/webhookSignature";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  providerId: z.number().int().positive(),
  scenario: z.enum(["success", "failed", "duplicate", "invalid_signature"]),
});

type Step = { step: string; httpStatus: number; response: unknown };

export async function POST(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {}
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { providerId, scenario } = parsed.data;

  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "WEBHOOK_SECRET is not configured" }, { status: 500 });

  const provider = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!provider) return NextResponse.json({ error: "Provider not found" }, { status: 404 });

  const origin = new URL(req.url).origin;
  const steps: Step[] = [];

  const snapshot = async () => {
    const p = await prisma.provider.findUniqueOrThrow({ where: { id: providerId } });
    return { subscriptionStatus: p.subscriptionStatus, quotaUsed: p.quotaUsed, monthlyQuota: p.monthlyQuota };
  };

  async function http(url: string, init: RequestInit) {
    const res = await fetch(url, { ...init, cache: "no-store" });
    return { httpStatus: res.status, response: (await res.json().catch(() => null)) as unknown };
  }

  async function subscribe(): Promise<string | undefined> {
    const r = await http(`${origin}/api/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId }),
    });
    steps.push({ step: "POST /api/subscribe", ...r });
    return (r.response as { orderId?: string } | null)?.orderId;
  }

  // signature: a string to send as-is, null for "no header", or "valid" to sign correctly
  async function webhook(label: string, payload: object, signature: string | null) {
    const raw = JSON.stringify(payload);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const sig = signature === "valid" ? signPayload(raw, secret!) : signature;
    if (sig !== null) headers["x-signature"] = sig;
    const r = await http(`${origin}/api/webhook/payment-success`, { method: "POST", headers, body: raw });
    steps.push({ step: label, ...r });
  }

  const before = await snapshot();
  const orderId = await subscribe();
  if (!orderId) {
    return NextResponse.json({ summary: "Subscribe failed", before, steps }, { status: 409 });
  }

  const eventId = `evt_${randomBytes(8).toString("hex")}`;
  const success = { eventId, type: "payment.success", orderId };

  if (scenario === "success") {
    await webhook("Webhook payment.success (valid signature)", success, "valid");
  } else if (scenario === "failed") {
    await webhook(
      "Webhook payment.failed (valid signature)",
      { eventId, type: "payment.failed", orderId, reason: "Card declined (simulated)" },
      "valid"
    );
  } else if (scenario === "duplicate") {
    await webhook("Webhook delivery #1 (first time)", success, "valid");
    await Promise.all(
      [2, 3, 4].map((n) => webhook(`Webhook delivery #${n} (same eventId, replayed at once)`, success, "valid"))
    );
  } else {
    await webhook("Webhook with WRONG signature", success, "0".repeat(64));
    await webhook("Webhook with NO signature", success, null);
  }

  const afterState = await snapshot();
  const replies = steps
    .filter((s) => s.step.startsWith("Webhook"))
    .map((s) => (s.response as { result?: string } | null)?.result ?? `HTTP ${s.httpStatus}`);

  return NextResponse.json({
    summary:
      `${provider.name}: ${before.subscriptionStatus} -> ${afterState.subscriptionStatus}, ` +
      `quota used ${before.quotaUsed} -> ${afterState.quotaUsed}. Webhook replies: ${replies.join(", ")}`,
    before,
    after: afterState,
    steps,
  });
}