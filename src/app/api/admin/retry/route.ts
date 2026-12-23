import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdmin } from "@/lib/adminAuth";
import { retryAllPending, type RetryResult } from "@/lib/allocation";
import { notifyLead, retryFailedNotifications } from "@/lib/notify";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ target: z.enum(["allocations", "notifications", "all"]).default("all") });

export async function POST(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {}
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid target" }, { status: 400 });
  const { target } = parsed.data;

  const out: Record<string, unknown> = {};
  const parts: string[] = [];

  if (target === "allocations" || target === "all") {
    const results = await retryAllPending();
    const assigned = results.filter(
      (r): r is Extract<RetryResult, { outcome: "ASSIGNED" }> => r.outcome === "ASSIGNED"
    );
    // Newly assigned leads have never been emailed: notify them now
    await Promise.allSettled(assigned.map((r) => notifyLead(r.leadId)));
    const stillPending = results.filter((r) => r.outcome === "STILL_PENDING").length;
    out.allocations = {
      tried: results.length,
      assigned: assigned.length,
      stillPending,
      details: results.map((r) => ({
        leadId: r.leadId,
        outcome: r.outcome,
        ...(r.outcome === "STILL_PENDING" ? { reason: r.reason } : {}),
      })),
    };
    parts.push(`allocations: tried ${results.length}, assigned ${assigned.length}, still pending ${stillPending}`);
  }

  if (target === "notifications" || target === "all") {
    const s = await retryFailedNotifications();
    out.notifications = s;
    parts.push(`notifications: tried ${s.tried}, sent ${s.sent}, failed ${s.failed}, skipped ${s.skipped}`);
  }

  return NextResponse.json({ summary: parts.join(" | "), ...out });
}