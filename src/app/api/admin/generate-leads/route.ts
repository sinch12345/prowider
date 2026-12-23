import { NextResponse, after } from "next/server";
import { z } from "zod";
import { randomInt } from "crypto";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/adminAuth";
import { submitLead, type NewLeadInput } from "@/lib/allocation";
import { notifyLead } from "@/lib/notify";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  count: z.number().int().min(1).max(20),
  mode: z.enum(["random", "duplicates"]).default("random"),
});

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Chennai", "Pune"];
const randomMobile = () => `9${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;

export async function POST(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {}
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "count must be between 1 and 20" }, { status: 400 });
  }
  const { count, mode } = parsed.data;

  const [services, providers] = await Promise.all([
    prisma.service.findMany({ orderBy: { id: "asc" } }),
    prisma.provider.findMany({ select: { id: true, name: true } }),
  ]);
  const providerName = new Map(providers.map((p) => [p.id, p.name]));
  const serviceName = new Map(services.map((s) => [s.id, s.name]));

  // "random": different mobile numbers, services rotated. "duplicates": one mobile + one service, many times.
  const offset = randomInt(0, services.length);
  const used = new Set<string>();
  const sharedMobile = randomMobile();
  const inputs: NewLeadInput[] = [];
  for (let i = 0; i < count; i++) {
    let mobile = sharedMobile;
    if (mode === "random") {
      do {
        mobile = randomMobile();
      } while (used.has(mobile));
      used.add(mobile);
    }
    const service = mode === "duplicates" ? services[offset] : services[(offset + i) % services.length];
    inputs.push({
      customerName: `Test Customer ${i + 1}`,
      mobile,
      city: CITIES[i % CITIES.length],
      serviceId: service.id,
      description: `Generated test enquiry #${i + 1} for ${service.name}`,
    });
  }

  // Fire everything at the same time
  const t0 = Date.now();
  const settled = await Promise.allSettled(inputs.map((i) => submitLead(i)));
  const ms = Date.now() - t0;

  const results = settled.map((s, i) => {
    const base = { mobile: inputs[i].mobile, service: serviceName.get(inputs[i].serviceId) };
    if (s.status === "rejected") {
      return { ...base, outcome: "ERROR", error: String(s.reason?.message ?? s.reason).slice(0, 200) };
    }
    const r = s.value;
    if (r.outcome === "ASSIGNED") {
      return {
        ...base,
        outcome: "ASSIGNED",
        leadId: r.leadId,
        providers: r.providerIds.map((id) => providerName.get(id) ?? `#${id}`),
      };
    }
    if (r.outcome === "PENDING") {
      return { ...base, outcome: "PENDING", leadId: r.leadId, reason: r.reason };
    }
    return { ...base, outcome: "DUPLICATE" };
  });

  const assignedIds = settled.flatMap((s) =>
    s.status === "fulfilled" && s.value.outcome === "ASSIGNED" ? [s.value.leadId] : []
  );
  after(async () => {
    await Promise.allSettled(assignedIds.map((id) => notifyLead(id)));
  });

  const n = (o: string) => results.filter((r) => r.outcome === o).length;
  return NextResponse.json({
    summary:
      `${count} submitted at once: assigned ${n("ASSIGNED")}, pending ${n("PENDING")}, ` +
      `duplicate ${n("DUPLICATE")}, errors ${n("ERROR")} (${ms} ms)`,
    results,
  });
}