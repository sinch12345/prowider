import { PrismaClient, RuleType } from "@prisma/client";
import { currentPeriod } from "../src/lib/period";

const prisma = new PrismaClient();

// provider number -> service numbers it offers
const PROVIDER_SERVICES: Record<number, number[]> = {
  1: [1, 3], 2: [1, 3], 3: [1, 3], 4: [1, 3],
  5: [2, 3], 6: [2, 3], 7: [2, 3], 8: [2, 3],
};

// service number -> mandatory providers and rotation pool
const RULES: Record<number, { mandatory: number[]; pool: number[] }> = {
  1: { mandatory: [1], pool: [2, 3, 4] },
  2: { mandatory: [5], pool: [6, 7, 8] },
  3: { mandatory: [1, 4], pool: [2, 3, 5, 6, 7, 8] },
};

async function main() {
  const serviceId: Record<number, number> = {};
  const providerId: Record<number, number> = {};

  for (const n of [1, 2, 3]) {
    const s = await prisma.service.upsert({
      where: { name: `Service ${n}` },
      update: {},
      create: { name: `Service ${n}` },
    });
    serviceId[n] = s.id;
  }

  for (let n = 1; n <= 8; n++) {
    const p = await prisma.provider.upsert({
      where: { name: `Provider ${n}` },
      update: {}, // never overwrite quota usage on re-seed
      create: {
        name: `Provider ${n}`,
        email: `provider${n}@example.com`,
        monthlyQuota: 10,
        quotaPeriod: currentPeriod(),
      },
    });
    providerId[n] = p.id;
  }

  await prisma.providerService.createMany({
    data: Object.entries(PROVIDER_SERVICES).flatMap(([p, services]) =>
      services.map((s) => ({ providerId: providerId[+p], serviceId: serviceId[s] }))
    ),
    skipDuplicates: true,
  });

  for (const [sNum, rule] of Object.entries(RULES)) {
    const entries: [number, RuleType][] = [
      ...rule.mandatory.map((p): [number, RuleType] => [p, "MANDATORY"]),
      ...rule.pool.map((p): [number, RuleType] => [p, "POOL"]),
    ];
    for (const [pNum, type] of entries) {
      await prisma.allocationRule.upsert({
        where: {
          serviceId_providerId: { serviceId: serviceId[+sNum], providerId: providerId[pNum] },
        },
        update: { type },
        create: { serviceId: serviceId[+sNum], providerId: providerId[pNum], type },
      });
    }
    await prisma.rotationCursor.upsert({
      where: { serviceId: serviceId[+sNum] },
      update: {},
      create: { serviceId: serviceId[+sNum], position: 0 },
    });
  }

  console.log("Seed complete");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());