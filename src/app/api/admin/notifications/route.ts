import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/adminAuth";
import { retryFailedNotifications, SIMULATE_FAILURE_KEY } from "@/lib/notify";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

export async function GET(req: Request) {
  if (!isAdmin(req)) return unauthorized();

  const grouped = await prisma.leadAssignment.groupBy({
    by: ["notificationStatus"],
    _count: { _all: true },
  });
  const counts = { PENDING: 0, SENT: 0, FAILED: 0 } as Record<string, number>;
  for (const g of grouped) counts[g.notificationStatus] = g._count._all;

  const failed = await prisma.leadAssignment.findMany({
    where: { notificationStatus: "FAILED" },
    orderBy: { id: "desc" },
    take: 20,
    select: {
      id: true,
      leadId: true,
      notificationAttempts: true,
      lastNotificationError: true,
      provider: { select: { name: true } },
    },
  });

  return NextResponse.json({
    counts,
    simulateFailure: (await getSetting(SIMULATE_FAILURE_KEY, "false")) === "true",
    failed: failed.map((f) => ({
      assignmentId: f.id,
      leadId: f.leadId,
      provider: f.provider.name,
      attempts: f.notificationAttempts,
      error: f.lastNotificationError,
    })),
  });
}

export async function POST(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  return NextResponse.json(await retryFailedNotifications());
}