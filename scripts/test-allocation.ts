import { prisma } from "../src/lib/db";
import { submitLead } from "../src/lib/allocation";
import { currentPeriod } from "../src/lib/period";

let counter = 7000000000;
const nextMobile = () => String(++counter);

async function reset() {
  await prisma.leadAssignment.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.provider.updateMany({
    data: { quotaUsed: 0, quotaPeriod: currentPeriod(), isActive: true },
  });
  await prisma.rotationCursor.updateMany({ data: { position: 0 } });
}

async function providersOf(leadId: number) {
  const rows = await prisma.leadAssignment.findMany({
    where: { leadId },
    include: { provider: true },
    orderBy: { providerId: "asc" },
  });
  return rows.map((r) => r.provider.name.replace("Provider ", "P")).join(", ");
}

function report(name: string, rows: unknown[]) {
  console.log(`${rows.length === 0 ? "PASS" : "FAIL"}  ${name}`);
  if (rows.length) console.log(rows);
}

async function checkInvariants() {
  console.log("\n--- Database invariants ---");

  report(
    "Every ASSIGNED lead has exactly 3 assignments",
    await prisma.$queryRaw`
      SELECT l.id FROM "Lead" l
      WHERE l.status = 'ASSIGNED'
        AND (SELECT COUNT(*) FROM "LeadAssignment" a WHERE a."leadId" = l.id) <> 3`
  );
  report(
    "PENDING leads have no assignments (no partial allocation)",
    await prisma.$queryRaw`
      SELECT l.id FROM "Lead" l
      WHERE l.status = 'PENDING_ALLOCATION'
        AND EXISTS (SELECT 1 FROM "LeadAssignment" a WHERE a."leadId" = l.id)`
  );
  report(
    "Provider quotaUsed equals number of assignments",
    await prisma.$queryRaw`
      SELECT p.id, p."quotaUsed" FROM "Provider" p
      WHERE p."quotaUsed" <> (SELECT COUNT(*) FROM "LeadAssignment" a WHERE a."providerId" = p.id)`
  );
  report(
    "No provider above monthly quota",
    await prisma.$queryRaw`
      SELECT id FROM "Provider" WHERE "quotaUsed" > "monthlyQuota"`
  );
  report(
    "Mandatory providers present on every ASSIGNED lead",
    await prisma.$queryRaw`
      SELECT l.id, r."providerId" FROM "Lead" l
      JOIN "AllocationRule" r ON r."serviceId" = l."serviceId" AND r.type = 'MANDATORY'
      WHERE l.status = 'ASSIGNED'
        AND NOT EXISTS (
          SELECT 1 FROM "LeadAssignment" a
          WHERE a."leadId" = l.id AND a."providerId" = r."providerId")`
  );
  report(
    "No duplicate (mobile, service) leads",
    await prisma.$queryRaw`
      SELECT mobile, "serviceId" FROM "Lead"
      GROUP BY mobile, "serviceId" HAVING COUNT(*) > 1`
  );
}

async function main() {
  const services = await prisma.service.findMany();
  const sid = (n: number) => services.find((s) => s.name === `Service ${n}`)!.id;
  const mk = (n: number, mobile = nextMobile()) => ({
    customerName: "Test User",
    mobile,
    city: "Bengaluru",
    serviceId: sid(n),
    description: "Test enquiry",
  });

  await reset();

  // ---- Test 1: sequential rotation ----
  console.log("\n=== Test 1: sequential rotation ===");
  const plan: [number, string][] = [
    [1, "P1, P2, P3"], [1, "P1, P2, P4"], [1, "P1, P3, P4"], [1, "P1, P2, P3"],
    [2, "P5, P6, P7"], [2, "P5, P6, P8"],
    [3, "P1, P2, P4"], [3, "P1, P3, P4"],
  ];
  for (const [svc, expected] of plan) {
    const r = await submitLead(mk(svc));
    const got = r.outcome === "ASSIGNED" ? await providersOf(r.leadId) : r.outcome;
    console.log(`${got === expected ? "PASS" : "FAIL"}  Service ${svc}: got [${got}] expected [${expected}]`);
  }

  // ---- Test 2: duplicate rule ----
  console.log("\n=== Test 2: duplicate rule ===");
  const m = nextMobile();
  const a = await submitLead(mk(1, m));
  const b = await submitLead(mk(2, m));
  const c = await submitLead(mk(1, m));
  console.log(`${a.outcome === "ASSIGNED" ? "PASS" : "FAIL"}  same mobile, Service 1 -> ${a.outcome}`);
  console.log(`${b.outcome === "ASSIGNED" ? "PASS" : "FAIL"}  same mobile, Service 2 -> ${b.outcome}`);
  console.log(`${c.outcome === "DUPLICATE" ? "PASS" : "FAIL"}  same mobile, Service 1 again -> ${c.outcome}`);

  // ---- Test 3: simultaneous duplicates ----
  console.log("\n=== Test 3: 5 simultaneous identical enquiries ===");
  const dm = nextMobile();
  const dups = await Promise.all(Array.from({ length: 5 }, () => submitLead(mk(2, dm))));
  const created = dups.filter((r) => r.outcome !== "DUPLICATE").length;
  const rejected = dups.filter((r) => r.outcome === "DUPLICATE").length;
  console.log(`${created === 1 && rejected === 4 ? "PASS" : "FAIL"}  created=${created} (expect 1), duplicates=${rejected} (expect 4)`);

  // ---- Test 4: 20 simultaneous leads from a clean slate ----
  console.log("\n=== Test 4: 20 simultaneous leads ===");
  await reset();
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => submitLead(mk((i % 3) + 1)))
  );
  const count = (o: string) => results.filter((r) => r.outcome === o).length;
  console.log(`ASSIGNED=${count("ASSIGNED")}  PENDING=${count("PENDING")}  DUPLICATE=${count("DUPLICATE")}`);
  console.log("(Provider 1 is mandatory for 13 of these leads but has only 10 quota, so at least 3 must be PENDING)");

  const providers = await prisma.provider.findMany({ orderBy: { id: "asc" } });
  console.log(providers.map((p) => `${p.name.replace("Provider ", "P")}: ${p.quotaUsed}/${p.monthlyQuota}`).join("   "));

  await checkInvariants();

  await reset();
  console.log("\nTest data cleaned up.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());