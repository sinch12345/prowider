import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { currentPeriod } from "./period";

type Tx = Prisma.TransactionClient;

const REQUIRED_PROVIDERS = 3;

export type SubmitResult =
  | { outcome: "ASSIGNED"; leadId: number; providerIds: number[] }
  | { outcome: "PENDING"; leadId: number; reason: string }
  | { outcome: "DUPLICATE" };

export type RetryResult =
  | { outcome: "ASSIGNED"; leadId: number; providerIds: number[] }
  | { outcome: "STILL_PENDING"; leadId: number; reason: string }
  | { outcome: "NOT_PENDING"; leadId: number }
  | { outcome: "NOT_FOUND"; leadId: number };

export type NewLeadInput = {
  customerName: string;
  mobile: string; // already normalized by the API layer
  city: string;
  serviceId: number;
  description: string;
};

type LockedProvider = {
  id: number;
  isActive: boolean;
  monthlyQuota: number;
  quotaUsed: number;
  quotaPeriod: string;
};

type AllocOutcome =
  | { assigned: true; providerIds: number[] }
  | { assigned: false; reason: string };

const TX_OPTIONS = { maxWait: 15000, timeout: 30000 };

/**
 * Core allocation. MUST run inside a transaction.
 * Lock order (always the same, so transactions cannot deadlock):
 *   lead row -> rotation cursor row -> provider rows (ascending id)
 */
async function allocateInTx(
  tx: Tx,
  leadId: number,
  serviceId: number
): Promise<AllocOutcome> {
  const period = currentPeriod();

  // 1. Load the persisted rules for this service
  const rules = await tx.allocationRule.findMany({
    where: { serviceId },
    include: { provider: { select: { name: true } } },
  });
  const nameOf = new Map(rules.map((r) => [r.providerId, r.provider.name]));

  const mandatoryIds = rules
    .filter((r) => r.type === "MANDATORY")
    .map((r) => r.providerId)
    .sort((a, b) => a - b);
  const poolIds = rules
    .filter((r) => r.type === "POOL" && !mandatoryIds.includes(r.providerId))
    .map((r) => r.providerId)
    .sort((a, b) => a - b);

  if (mandatoryIds.length + poolIds.length === 0) {
    return markPending(tx, leadId, "No allocation rules configured for this service");
  }

  // 2. Lock the rotation cursor (serializes all leads of the same service)
  const cursorRows = await tx.$queryRaw<{ position: number }[]>`
    SELECT "position" FROM "RotationCursor"
    WHERE "serviceId" = ${serviceId}
    FOR UPDATE`;
  if (cursorRows.length === 0) {
    throw new Error(`RotationCursor missing for service ${serviceId}`);
  }
  const cursorPos = cursorRows[0].position;

  // 3. Lock every provider involved, in ascending id order
  const allIds = [...mandatoryIds, ...poolIds];
  const locked = await tx.$queryRaw<LockedProvider[]>`
    SELECT id, "isActive", "monthlyQuota", "quotaUsed", "quotaPeriod"
    FROM "Provider"
    WHERE id IN (${Prisma.join(allIds)})
    ORDER BY id
    FOR UPDATE`;

  // 4. Lazy monthly reset for providers still holding an old month
  const stale = locked.filter((p) => p.quotaPeriod !== period);
  if (stale.length > 0) {
    await tx.$executeRaw`
      UPDATE "Provider"
      SET "quotaUsed" = 0, "quotaPeriod" = ${period}
      WHERE id IN (${Prisma.join(stale.map((p) => p.id))})
        AND "quotaPeriod" <> ${period}`;
    for (const p of stale) {
      p.quotaUsed = 0;
      p.quotaPeriod = period;
    }
  }

  const byId = new Map(locked.map((p) => [p.id, p]));
  const isEligible = (id: number) => {
    const p = byId.get(id);
    return !!p && p.isActive && p.quotaUsed < p.monthlyQuota;
  };

  // 5. Mandatory providers must ALL be available, otherwise: pending
  const blockers = mandatoryIds
    .filter((id) => !isEligible(id))
    .map((id) => {
      const p = byId.get(id);
      const why = !p ? "not found" : !p.isActive ? "inactive" : "monthly quota exhausted";
      return `${nameOf.get(id) ?? `Provider ${id}`} (${why})`;
    });
  if (blockers.length > 0) {
    return markPending(tx, leadId, `Mandatory provider unavailable: ${blockers.join(", ")}`);
  }

  // 6. Pick the remaining providers by rotation, starting at the saved cursor
  const need = REQUIRED_PROVIDERS - mandatoryIds.length;
  const n = poolIds.length;
  const start = n > 0 ? cursorPos % n : 0;
  const picked: number[] = [];
  let lastIdx = -1;
  for (let i = 0; i < n && picked.length < need; i++) {
    const idx = (start + i) % n;
    if (isEligible(poolIds[idx])) {
      picked.push(poolIds[idx]);
      lastIdx = idx;
    }
  }
  if (picked.length < need) {
    return markPending(
      tx,
      leadId,
      `Not enough eligible rotation providers: needed ${need}, found ${picked.length}`
    );
  }
  const nextPos = lastIdx >= 0 ? (lastIdx + 1) % n : start;

  const chosen = [...mandatoryIds, ...picked];
  if (chosen.length !== REQUIRED_PROVIDERS || new Set(chosen).size !== chosen.length) {
    throw new Error("Allocation invariant violated"); // rolls everything back
  }

  // 7. Atomic, guarded quota update (one statement, all or nothing)
  const updated = await tx.$executeRaw`
    UPDATE "Provider"
    SET "quotaUsed" = "quotaUsed" + 1
    WHERE id IN (${Prisma.join(chosen)})
      AND "isActive" = true
      AND "quotaUsed" < "monthlyQuota"`;
  if (updated !== chosen.length) {
    throw new Error("Quota guard failed"); // rolls everything back
  }

  // 8. Create the assignments, advance the cursor, mark the lead assigned
  await tx.leadAssignment.createMany({
    data: [
      ...mandatoryIds.map((providerId) => ({ leadId, providerId, role: "MANDATORY" as const })),
      ...picked.map((providerId) => ({ leadId, providerId, role: "ROTATION" as const })),
    ],
  });
  await tx.rotationCursor.update({
    where: { serviceId },
    data: { position: nextPos },
  });
  await tx.lead.update({
    where: { id: leadId },
    data: { status: "ASSIGNED", pendingReason: null, allocatedAt: new Date() },
  });

  return { assigned: true, providerIds: chosen };
}

async function markPending(tx: Tx, leadId: number, reason: string): Promise<AllocOutcome> {
  await tx.lead.update({
    where: { id: leadId },
    data: { status: "PENDING_ALLOCATION", pendingReason: reason },
  });
  return { assigned: false, reason };
}

/** Save a new enquiry and allocate it, atomically. */
export async function submitLead(input: NewLeadInput): Promise<SubmitResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.create({ data: input });
      const r = await allocateInTx(tx, lead.id, lead.serviceId);
      return r.assigned
        ? { outcome: "ASSIGNED" as const, leadId: lead.id, providerIds: r.providerIds }
        : { outcome: "PENDING" as const, leadId: lead.id, reason: r.reason };
    }, TX_OPTIONS);
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002" &&
      String(e.meta?.target).includes("mobile")
    ) {
      return { outcome: "DUPLICATE" };
    }
    throw e;
  }
}

/** Try again to allocate a lead that is PENDING_ALLOCATION. Safe to call repeatedly. */
export async function retryPendingLead(leadId: number): Promise<RetryResult> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: number; serviceId: number; status: string }[]>`
      SELECT id, "serviceId", status::text AS status
      FROM "Lead" WHERE id = ${leadId} FOR UPDATE`;
    const lead = rows[0];
    if (!lead) return { outcome: "NOT_FOUND" as const, leadId };
    if (lead.status !== "PENDING_ALLOCATION") {
      return { outcome: "NOT_PENDING" as const, leadId };
    }
    const r = await allocateInTx(tx, lead.id, lead.serviceId);
    return r.assigned
      ? { outcome: "ASSIGNED" as const, leadId, providerIds: r.providerIds }
      : { outcome: "STILL_PENDING" as const, leadId, reason: r.reason };
  }, TX_OPTIONS);
}

/** Retry all pending leads, oldest first. */
export async function retryAllPending(limit = 50): Promise<RetryResult[]> {
  const pending = await prisma.lead.findMany({
    where: { status: "PENDING_ALLOCATION" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
    take: limit,
  });
  const results: RetryResult[] = [];
  for (const { id } of pending) {
    results.push(await retryPendingLead(id));
  }
  return results;
}