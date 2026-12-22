import { NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes } from "crypto";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const SUBSCRIPTION_PRICE_PAISE = 99900; // Rs 999
const schema = z.object({ providerId: z.coerce.number().int().positive() });

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "providerId is required" }, { status: 400 });
  }
  const { providerId } = parsed.data;

  const provider = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!provider) return NextResponse.json({ error: "Provider not found" }, { status: 404 });
  if (!provider.isActive) {
    return NextResponse.json({ error: "Provider is inactive" }, { status: 409 });
  }

  // Reuse a recent unpaid order instead of piling up pending payments
  const existing = await prisma.payment.findFirst({
    where: {
      providerId,
      status: "PENDING",
      createdAt: { gt: new Date(Date.now() - 30 * 60_000) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    return NextResponse.json({
      paymentId: existing.id,
      orderId: existing.gatewayOrderId,
      amountPaise: existing.amountPaise,
      status: existing.status,
      reused: true,
    });
  }

  const orderId = `order_${randomBytes(9).toString("hex")}`;
  const [payment] = await prisma.$transaction([
    prisma.payment.create({
      data: { providerId, amountPaise: SUBSCRIPTION_PRICE_PAISE, gatewayOrderId: orderId },
    }),
    // Only a brand-new subscriber becomes PENDING; an active one stays ACTIVE while renewing
    prisma.provider.updateMany({
      where: { id: providerId, subscriptionStatus: "INACTIVE" },
      data: { subscriptionStatus: "PENDING" },
    }),
  ]);

  return NextResponse.json(
    {
      paymentId: payment.id,
      orderId: payment.gatewayOrderId,
      amountPaise: payment.amountPaise,
      status: payment.status,
      reused: false,
    },
    { status: 201 }
  );
}