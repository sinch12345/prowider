import { prisma } from "./db";
import { getSetting } from "./settings";

export const SIMULATE_FAILURE_KEY = "notify.simulateFailure";

type Message = { to: string; subject: string; text: string };

/** Sends one email. Throws on any failure. */
async function sendEmail(msg: Message): Promise<void> {
  if ((await getSetting(SIMULATE_FAILURE_KEY, "false")) === "true") {
    throw new Error("Simulated email provider failure");
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    // Default: simulated delivery, visible in the server log
    console.log(`[email:simulated] to=${msg.to} | ${msg.subject}`);
    return;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? "onboarding@resend.dev",
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
    }),
  });
  if (!res.ok) {
    throw new Error(`Email provider ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

export type NotifyOutcome = "SENT" | "FAILED" | "SKIPPED";

/**
 * Sends the notification for ONE assignment.
 * The claim below is atomic, so two concurrent callers can never both send it.
 * This function never creates or deletes assignments: it only updates notification columns.
 */
export async function sendAssignmentNotification(assignmentId: number): Promise<NotifyOutcome> {
  const claimed = await prisma.$executeRaw`
    UPDATE "LeadAssignment"
    SET "notificationAttempts" = "notificationAttempts" + 1,
        "notificationLockedUntil" = now() + interval '60 seconds'
    WHERE id = ${assignmentId}
      AND "notificationStatus"::text <> 'SENT'
      AND ("notificationLockedUntil" IS NULL OR "notificationLockedUntil" < now())`;
  if (claimed === 0) return "SKIPPED"; // already sent, or another worker has it

  const a = await prisma.leadAssignment.findUnique({
    where: { id: assignmentId },
    include: { lead: { include: { service: true } }, provider: true },
  });
  if (!a) return "SKIPPED";

  try {
    await sendEmail({
      to: a.provider.email,
      subject: `New ${a.lead.service.name} lead from ${a.lead.customerName}`,
      text:
        `Customer: ${a.lead.customerName}\nMobile: ${a.lead.mobile}\nCity: ${a.lead.city}\n` +
        `Service: ${a.lead.service.name}\n\n${a.lead.description}`,
    });
    await prisma.leadAssignment.update({
      where: { id: assignmentId },
      data: {
        notificationStatus: "SENT",
        notifiedAt: new Date(),
        lastNotificationError: null,
        notificationLockedUntil: null,
      },
    });
    return "SENT";
  } catch (e) {
    await prisma.leadAssignment.update({
      where: { id: assignmentId },
      data: {
        notificationStatus: "FAILED",
        lastNotificationError: (e instanceof Error ? e.message : String(e)).slice(0, 500),
        notificationLockedUntil: null,
      },
    });
    return "FAILED";
  }
}

/** Notify every provider of a lead. Each assignment succeeds or fails independently. */
export async function notifyLead(leadId: number): Promise<void> {
  try {
    const rows = await prisma.leadAssignment.findMany({
      where: { leadId, notificationStatus: { not: "SENT" } },
      select: { id: true },
    });
    await Promise.allSettled(rows.map((r) => sendAssignmentNotification(r.id)));
  } catch (e) {
    console.error("notifyLead failed", leadId, e); // lead and assignments are already safe
  }
}

export type RetrySummary = { tried: number; sent: number; failed: number; skipped: number };

/** Retries FAILED notifications, plus PENDING ones older than 2 minutes (a worker that died). */
export async function retryFailedNotifications(limit = 50): Promise<RetrySummary> {
  const twoMinutesAgo = new Date(Date.now() - 2 * 60_000);
  const rows = await prisma.leadAssignment.findMany({
    where: {
      OR: [
        { notificationStatus: "FAILED" },
        { notificationStatus: "PENDING", assignedAt: { lt: twoMinutesAgo } },
      ],
    },
    orderBy: { id: "asc" },
    take: limit,
    select: { id: true },
  });

  const summary: RetrySummary = { tried: rows.length, sent: 0, failed: 0, skipped: 0 };
  for (const { id } of rows) {
    const o = await sendAssignmentNotification(id);
    if (o === "SENT") summary.sent++;
    else if (o === "FAILED") summary.failed++;
    else summary.skipped++;
  }
  return summary;
}