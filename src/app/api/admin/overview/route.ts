import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/adminAuth";
import { currentPeriod } from "@/lib/period";
import { getSetting } from "@/lib/settings";
import { SIMULATE_FAILURE_KEY } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const period = currentPeriod();
  const [providers, pendingLeads, notifGroups, failed, logs, payments, simulate, leadGroups] =
    await Promise.all([
      prisma.provider.findMany({
        orderBy: { id: "asc" },
        include: { _count: { select: { assignments: true } } },
      }),
      prisma.lead.findMany({
        where: { status: "PENDING_ALLOCATION" },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { service: { select: { name: true } } },
      }),
      prisma.leadAssignment.groupBy({ by: ["notificationStatus"], _count: { _all: true } }),
      prisma.leadAssignment.findMany({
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
      }),
      prisma.webhookLog.findMany({ orderBy: { id: "desc" }, take: 10 }),
      prisma.payment.findMany({
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { provider: { select: { name: true } } },
      }),
      getSetting(SIMULATE_FAILURE_KEY, "false"),
      prisma.lead.groupBy({ by: ["status"], _count: { _all: true } }),
    ]);

  const counts: Record<string, number> = { PENDING: 0, SENT: 0, FAILED: 0 };
  for (const g of notifGroups) counts[g.notificationStatus] = g._count._all;
  const leadCounts: Record<string, number> = { ASSIGNED: 0, PENDING_ALLOCATION: 0 };
  for (const g of leadGroups) leadCounts[g.status] = g._count._all;

  return NextResponse.json({
    period,
    providers: providers.map((p) => {
      const used = p.quotaPeriod === period ? p.quotaUsed : 0;
      return {
        id: p.id,
        name: p.name,
        isActive: p.isActive,
        subscriptionStatus: p.subscriptionStatus,
        monthlyQuota: p.monthlyQuota,
        quotaUsed: used,
        remaining: Math.max(p.monthlyQuota - used, 0),
        totalReceived: p._count.assignments,
      };
    }),
    leadCounts,
    pendingLeads: pendingLeads.map((l) => ({
      id: l.id,
      customerName: l.customerName,
      mobile: l.mobile,
      service: l.service.name,
      reason: l.pendingReason,
      createdAt: l.createdAt,
    })),
    notifications: {
      counts,
      simulateFailure: simulate === "true",
      failed: failed.map((f) => ({
        assignmentId: f.id,
        leadId: f.leadId,
        provider: f.provider.name,
        attempts: f.notificationAttempts,
        error: f.lastNotificationError,
      })),
    },
    webhookLogs: logs,
    payments: payments.map((p) => ({
      id: p.id,
      provider: p.provider.name,
      status: p.status,
      amountPaise: p.amountPaise,
      gatewayOrderId: p.gatewayOrderId,
      failureReason: p.failureReason,
      createdAt: p.createdAt,
    })),
  });
}