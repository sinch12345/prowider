import { prisma } from "./db";
import { currentPeriod } from "./period";

/** A short string that changes whenever anything the dashboard shows changes. */
export async function getChangeSignature(): Promise<string> {
  const rows = await prisma.$queryRaw<{ sig: string }[]>`
    SELECT
      (SELECT COALESCE(MAX(id), 0) FROM "LeadAssignment")::text || ':' ||
      (SELECT COUNT(*) FROM "LeadAssignment")::text || ':' ||
      (SELECT COALESCE(SUM("quotaUsed"), 0) FROM "Provider")::text || ':' ||
      (SELECT COALESCE(SUM("monthlyQuota"), 0) FROM "Provider")::text || ':' ||
      (SELECT COUNT(*) FROM "Provider" WHERE "isActive")::text || ':' ||
      (SELECT COALESCE(string_agg(left("subscriptionStatus"::text, 1), '' ORDER BY id), '') FROM "Provider")
      AS sig`;
  return `${rows[0].sig}:${currentPeriod()}`;
}