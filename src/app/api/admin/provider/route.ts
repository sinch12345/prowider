import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/adminAuth";
import { currentPeriod } from "@/lib/period";

export const dynamic = "force-dynamic";

const schema = z.object({
  providerId: z.number().int().positive(),
  isActive: z.boolean().optional(),
  quotaUsed: z.number().int().min(0).optional(),
});

export async function POST(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {}
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { providerId, isActive, quotaUsed } = parsed.data;

  const p = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!p) return NextResponse.json({ error: "Provider not found" }, { status: 404 });
  if (quotaUsed !== undefined && quotaUsed > p.monthlyQuota) {
    return NextResponse.json({ error: `quotaUsed cannot exceed ${p.monthlyQuota}` }, { status: 400 });
  }

  const updated = await prisma.provider.update({
    where: { id: providerId },
    data: {
      ...(isActive !== undefined ? { isActive } : {}),
      ...(quotaUsed !== undefined ? { quotaUsed, quotaPeriod: currentPeriod() } : {}),
    },
  });
  return NextResponse.json({
    summary: `${updated.name}: ${updated.isActive ? "active" : "INACTIVE"}, quota used ${updated.quotaUsed}/${updated.monthlyQuota}`,
  });
}