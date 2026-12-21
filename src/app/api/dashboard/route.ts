import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentPeriod } from "@/lib/period";

export const dynamic = "force-dynamic";

export async function GET() {
  const period = currentPeriod();

  const providers = await prisma.provider.findMany({
    orderBy: { id: "asc" },
    include: {
      services: { include: { service: { select: { id: true, name: true } } } },
      _count: { select: { assignments: true } },
    },
  });

  return NextResponse.json({
    period,
    providers: providers.map((p) => {
      // A stale quotaPeriod means a new month started: effective usage is 0
      const used = p.quotaPeriod === period ? p.quotaUsed : 0;
      return {
        id: p.id,
        name: p.name,
        isActive: p.isActive,
        subscriptionStatus: p.subscriptionStatus,
        services: p.services.map((ps) => ps.service.name).sort(),
        monthlyQuota: p.monthlyQuota,
        quotaUsed: used,
        remainingQuota: Math.max(p.monthlyQuota - used, 0),
        totalReceived: p._count.assignments,
      };
    }),
  });
}