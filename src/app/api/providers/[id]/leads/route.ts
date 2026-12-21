import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(5),
  search: z.string().trim().max(100).optional(),
  serviceId: z.coerce.number().int().positive().optional(),
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const providerId = Number(id);
  if (!Number.isInteger(providerId) || providerId <= 0) {
    return NextResponse.json({ error: "Invalid provider id" }, { status: 400 });
  }

  const url = new URL(req.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query parameters" }, { status: 400 });
  }
  const { page, pageSize, search, serviceId } = parsed.data;

  const where = {
    providerId,
    lead: {
      ...(serviceId ? { serviceId } : {}),
      ...(search
        ? {
            OR: [
              { customerName: { contains: search, mode: "insensitive" as const } },
              { mobile: { contains: search } },
              { city: { contains: search, mode: "insensitive" as const } },
              { description: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
  };

  const [total, rows] = await Promise.all([
    prisma.leadAssignment.count({ where }),
    prisma.leadAssignment.findMany({
      where,
      orderBy: [{ assignedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { lead: { include: { service: { select: { name: true } } } } },
    }),
  ]);

  return NextResponse.json({
    page,
    pageSize,
    total,
    totalPages: Math.max(Math.ceil(total / pageSize), 1),
    leads: rows.map((a) => ({
      assignmentId: a.id,
      leadId: a.lead.id,
      customerName: a.lead.customerName,
      mobile: a.lead.mobile,
      city: a.lead.city,
      service: a.lead.service.name,
      description: a.lead.description,
      receivedAt: a.assignedAt,
    })),
  });
}