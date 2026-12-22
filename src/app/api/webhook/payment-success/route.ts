import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { verifySignature } from "@/lib/webhookSignature";
import { currentPeriod } from "@/lib/period";

export const dynamic = "force-dynamic";

const eventSchema = z.object({
  eventId: z.string().min(8).max(100),
  type: z.enum(["payment.success", "payment.failed"]),
  orderId: z.string().min(1).max(100),
  reason: z.string().max(300).optional(),
});

async function logCall(outcome: string, eventId: string | null, detail: string) {
  try {
    await prisma.webhookLog.create({ data: { outcome, eventId, detail } });
  } catch (e) {
    console.error("webhook log failed", e);
  }
}

export async function POST(req: Request) {
  // 1. Read the RAW body: the signature is computed over exactly these bytes
  const raw = await req.text();
  const signature = req.headers.get("x-signature");

  if (!verifySignature(raw, signature, process.env.WEBHOOK_SECRET)) {
    await logCall("INVALID_SIGNATURE", null, signature ? "Signature mismatch" : "Missing signature");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  // 2. Validate the payload
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    await logCall("BAD_REQUEST", null, "Body is not valid JSON");
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) {
    await logCall("BAD_REQUEST", null, "Payload failed validation");
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  const ev = parsed.data;

  const payment = await prisma.payment.findUnique({ where: { gatewayOrderId: ev.orderId } });
  if (!payment) {
    await logCall("BAD_REQUEST", ev.eventId, `Unknown order ${ev.orderId}`);
    return NextResponse.json({ error: "Unknown order" }, { status: 404 });
  }

  // 3. Process atomically
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // First statement: claim the event id. A duplicate fails here (P2002) and rolls back.
        await tx.paymentEvent.create({
          data: {
            eventId: ev.eventId,
            paymentId: payment.id,
            type: ev.type,
            payload: json as Prisma.InputJsonValue,
          },
        });

        // Lock the payment: only one event can settle it
        const rows = await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`;
        if (rows[0].status !== "PENDING") {
          await tx.webhookLog.create({
            data: {
              outcome: "IGNORED",
              eventId: ev.eventId,
              detail: `Payment already ${rows[0].status}; no changes made`,
            },
          });
          return "IGNORED" as const;
        }

        if (ev.type === "payment.success") {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: "SUCCESS", paidAt: new Date(), failureReason: null },
          });
          await tx.provider.update({
            where: { id: payment.providerId },
            data: {
              monthlyQuota: 10,
              quotaUsed: 0,
              quotaPeriod: currentPeriod(),
              subscriptionStatus: "ACTIVE",
              subscriptionActivatedAt: new Date(),
            },
          });
          await tx.webhookLog.create({
            data: { outcome: "PROCESSED", eventId: ev.eventId, detail: "Subscription activated, quota reset to 10" },
          });
          return "PROCESSED" as const;
        }

        // payment.failed
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: "FAILED", failureReason: ev.reason ?? "Payment failed" },
        });
        const stillPending = await tx.payment.count({
          where: { providerId: payment.providerId, status: "PENDING" },
        });
        if (stillPending === 0) {
          await tx.provider.updateMany({
            where: { id: payment.providerId, subscriptionStatus: "PENDING" },
            data: { subscriptionStatus: "INACTIVE" },
          });
        }
        await tx.webhookLog.create({
          data: { outcome: "FAILED_PAYMENT", eventId: ev.eventId, detail: ev.reason ?? "Payment failed" },
        });
        return "FAILURE_RECORDED" as const;
      },
      { maxWait: 15000, timeout: 15000 }
    );

    return NextResponse.json({ result });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // Same eventId seen before: nothing else was changed (the transaction rolled back)
      await prisma.paymentEvent.update({
        where: { eventId: ev.eventId },
        data: { duplicateCount: { increment: 1 } },
      });
      await logCall("DUPLICATE", ev.eventId, "Duplicate event ignored");
      return NextResponse.json({ result: "DUPLICATE" });
    }
    console.error("webhook failed", e);
    return NextResponse.json({ error: "Processing failed, please retry" }, { status: 500 });
  }
}