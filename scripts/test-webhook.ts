import { createHmac, randomBytes } from "crypto";
import { prisma } from "../src/lib/db";

try {
  process.loadEnvFile(".env");
} catch {}

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SECRET = process.env.WEBHOOK_SECRET ?? "";
if (!SECRET) {
  console.error("WEBHOOK_SECRET is missing from .env");
  process.exit(1);
}

const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("hex");
const uid = () => "evt_" + randomBytes(8).toString("hex");

async function hook(payload: object, signature?: string | null) {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const sig = signature === undefined ? sign(body) : signature;
  if (sig !== null) headers["x-signature"] = sig;
  const res = await fetch(`${BASE}/api/webhook/payment-success`, { method: "POST", headers, body });
  return { status: res.status, result: ((await res.json().catch(() => ({}))) as { result?: string }).result };
}

async function subscribe(providerId: number) {
  const res = await fetch(`${BASE}/api/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId }),
  });
  const b = (await res.json()) as { orderId: string; reused?: boolean };
  return { status: res.status, orderId: b.orderId, reused: b.reused };
}

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  -> " + detail}`);
}
const prov = (id: number) => prisma.provider.findUniqueOrThrow({ where: { id } });
const payOf = (orderId: string) => prisma.payment.findUniqueOrThrow({ where: { gatewayOrderId: orderId } });

async function main() {
  const p8 = await prisma.provider.findUniqueOrThrow({ where: { name: "Provider 8" } });
  const p7 = await prisma.provider.findUniqueOrThrow({ where: { name: "Provider 7" } });

  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.webhookLog.deleteMany();
  await prisma.provider.updateMany({
    where: { id: { in: [p7.id, p8.id] } },
    data: { quotaUsed: 7, subscriptionStatus: "INACTIVE" },
  });

  console.log("\n=== Subscribe ===");
  const s1 = await subscribe(p8.id);
  check("subscribe creates an order (201)", s1.status === 201 && !!s1.orderId, JSON.stringify(s1));
  let p = await prov(p8.id);
  check("provider is PENDING, quota untouched (no activation before webhook)", p.subscriptionStatus === "PENDING" && p.quotaUsed === 7, `${p.subscriptionStatus} ${p.quotaUsed}`);
  const s1b = await subscribe(p8.id);
  check("second subscribe reuses the same pending order", s1b.reused === true && s1b.orderId === s1.orderId);

  const evt = { eventId: uid(), type: "payment.success", orderId: s1.orderId };

  console.log("\n=== Signature checks ===");
  let r = await hook(evt, "0".repeat(64));
  check("wrong signature -> 401", r.status === 401, String(r.status));
  r = await hook(evt, null);
  check("missing signature -> 401", r.status === 401, String(r.status));
  const tamperedSig = sign(JSON.stringify(evt));
  r = await hook({ ...evt, eventId: uid() }, tamperedSig);
  check("tampered body (signature of another body) -> 401", r.status === 401, String(r.status));
  p = await prov(p8.id);
  check("still PENDING with quota 7 after rejected calls", p.subscriptionStatus === "PENDING" && p.quotaUsed === 7);

  console.log("\n=== Successful payment ===");
  r = await hook(evt);
  check("valid success -> 200 PROCESSED", r.status === 200 && r.result === "PROCESSED", JSON.stringify(r));
  p = await prov(p8.id);
  check("provider ACTIVE, quota reset to 0, limit 10", p.subscriptionStatus === "ACTIVE" && p.quotaUsed === 0 && p.monthlyQuota === 10);
  check("payment is SUCCESS", (await payOf(s1.orderId)).status === "SUCCESS");

  console.log("\n=== Duplicates ===");
  await prisma.provider.update({ where: { id: p8.id }, data: { quotaUsed: 4 } });
  r = await hook(evt);
  check("same event again -> DUPLICATE", r.status === 200 && r.result === "DUPLICATE", JSON.stringify(r));
  check("quota NOT reset again (still 4)", (await prov(p8.id)).quotaUsed === 4);
  const stored = await prisma.paymentEvent.findUniqueOrThrow({ where: { eventId: evt.eventId } });
  check("duplicateCount is 1", stored.duplicateCount === 1, String(stored.duplicateCount));
  r = await hook({ ...evt, eventId: uid() });
  check("new event id for an already-paid order -> IGNORED", r.result === "IGNORED", JSON.stringify(r));
  check("quota still 4", (await prov(p8.id)).quotaUsed === 4);

  console.log("\n=== 5 simultaneous identical webhooks (renewal) ===");
  await prisma.provider.update({ where: { id: p8.id }, data: { quotaUsed: 6 } });
  const s2 = await subscribe(p8.id);
  check("renewal creates a new order", s2.status === 201 && s2.orderId !== s1.orderId);
  const evt2 = { eventId: uid(), type: "payment.success", orderId: s2.orderId };
  const burst = await Promise.all(Array.from({ length: 5 }, () => hook(evt2)));
  const processed = burst.filter((b) => b.result === "PROCESSED").length;
  const dup = burst.filter((b) => b.result === "DUPLICATE").length;
  check("exactly 1 PROCESSED and 4 DUPLICATE", processed === 1 && dup === 4, `processed=${processed} dup=${dup}`);
  check("quota reset to 0", (await prov(p8.id)).quotaUsed === 0);
  const rows = await prisma.paymentEvent.findMany({ where: { eventId: evt2.eventId } });
  check("one stored event with duplicateCount 4", rows.length === 1 && rows[0].duplicateCount === 4, JSON.stringify(rows.map((x) => x.duplicateCount)));

  console.log("\n=== Failed payments ===");
  await prisma.provider.update({ where: { id: p8.id }, data: { quotaUsed: 3 } });
  const s3 = await subscribe(p8.id);
  r = await hook({ eventId: uid(), type: "payment.failed", orderId: s3.orderId, reason: "Card declined" });
  check("failed event -> FAILURE_RECORDED", r.status === 200 && r.result === "FAILURE_RECORDED", JSON.stringify(r));
  const failedPay = await payOf(s3.orderId);
  check("payment FAILED with reason", failedPay.status === "FAILED" && failedPay.failureReason === "Card declined");
  p = await prov(p8.id);
  check("quota unchanged (3), still ACTIVE", p.quotaUsed === 3 && p.subscriptionStatus === "ACTIVE");

  const s4 = await subscribe(p7.id);
  check("new subscriber is PENDING", (await prov(p7.id)).subscriptionStatus === "PENDING");
  await hook({ eventId: uid(), type: "payment.failed", orderId: s4.orderId, reason: "Insufficient funds" });
  p = await prov(p7.id);
  check("after failure: INACTIVE again, quota unchanged (7)", p.subscriptionStatus === "INACTIVE" && p.quotaUsed === 7);
  r = await hook({ eventId: uid(), type: "payment.success", orderId: s4.orderId });
  check("late success for an already FAILED payment is IGNORED", r.result === "IGNORED", JSON.stringify(r));
  check("provider 7 stays INACTIVE", (await prov(p7.id)).subscriptionStatus === "INACTIVE");

  console.log("\n=== Bad requests ===");
  r = await hook({ foo: "bar" });
  check("valid signature, invalid payload -> 400", r.status === 400, String(r.status));
  r = await hook({ eventId: uid(), type: "payment.success", orderId: "order_doesnotexist" });
  check("unknown order -> 404", r.status === 404, String(r.status));

  console.log("\n=== History ===");
  console.log("PaymentEvent rows:", await prisma.paymentEvent.count());
  const logs = await prisma.webhookLog.groupBy({ by: ["outcome"], _count: { _all: true } });
  console.log("WebhookLog:", logs.map((l) => `${l.outcome}=${l._count._all}`).join("  "));

  await prisma.provider.updateMany({
    where: { id: { in: [p7.id, p8.id] } },
    data: { quotaUsed: 0, subscriptionStatus: "INACTIVE" },
  });
  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} CHECK(S) FAILED`);
}

main()
  .catch((e) => {
    console.error(e);
    failures++;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(failures ? 1 : 0);
  });