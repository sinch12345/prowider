import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/adminAuth";
import { currentPeriod } from "@/lib/period";
import { SIMULATE_FAILURE_KEY } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { confirm?: unknown } = {};
  try {
    body = await req.json();
  } catch {}
  if (body.confirm !== "RESET") {
    return NextResponse.json({ error: 'Body must be {"confirm":"RESET"}' }, { status: 400 });
  }

  await prisma.$transaction([
    prisma.leadAssignment.deleteMany(),
    prisma.lead.deleteMany(),
    prisma.paymentEvent.deleteMany(),
    prisma.payment.deleteMany(),
    prisma.webhookLog.deleteMany(),
    prisma.provider.updateMany({
      data: {
        quotaUsed: 0,
        quotaPeriod: currentPeriod(),
        isActive: true,
        subscriptionStatus: "INACTIVE",
        subscriptionActivatedAt: null,
      },
    }),
    prisma.rotationCursor.updateMany({ data: { position: 0 } }),
    prisma.appSetting.deleteMany({ where: { key: SIMULATE_FAILURE_KEY } }),
  ]);

  return NextResponse.json({
    summary: "All leads, payments and logs deleted. Quotas, rotation and provider status reset.",
  });
}