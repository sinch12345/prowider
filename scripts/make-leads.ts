import { prisma } from "../src/lib/db";
import { submitLead } from "../src/lib/allocation";

async function main() {
  const count = Number(process.argv[2] ?? 8);
  const services = await prisma.service.findMany({ orderBy: { id: "asc" } });
  const cities = ["Bengaluru", "Mumbai", "Delhi", "Chennai"];

  for (let i = 0; i < count; i++) {
    const mobile = `8${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const r = await submitLead({
      customerName: `Demo Customer ${i + 1}`,
      mobile,
      city: cities[i % cities.length],
      serviceId: services[i % services.length].id,
      description: `Demo requirement number ${i + 1} for testing the dashboard`,
    });
    console.log(`${mobile} -> ${r.outcome}`);
  }
}

main().finally(() => prisma.$disconnect());