import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { leadSchema } from "@/lib/validation";
import { submitLead } from "@/lib/allocation";
import { after } from "next/server";
import { notifyLead } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = leadSchema.safeParse(body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return NextResponse.json({ error: "Validation failed", fieldErrors }, { status: 400 });
  }

  const service = await prisma.service.findUnique({ where: { id: parsed.data.serviceId } });
  if (!service) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: { serviceId: "Unknown service" } },
      { status: 400 }
    );
  }

  try {
    const result = await submitLead(parsed.data);

    if (result.outcome === "DUPLICATE") {
      return NextResponse.json(
        { error: `You have already submitted an enquiry for ${service.name} with this mobile number.` },
        { status: 409 }
      );
    }

     if (result.outcome === "ASSIGNED") {
      // Runs after the response is sent; a failure here never affects the lead
      after(() => notifyLead(result.leadId));
    }

    // PENDING still counts as success for the customer: the lead is saved.
    // The internal reason is NOT shown to the customer.
    return NextResponse.json(
      { ok: true, leadId: result.leadId, status: result.outcome === "ASSIGNED" ? "ASSIGNED" : "PENDING_ALLOCATION" },
      { status: 201 }
    );
  } catch (e) {
    console.error("submitLead failed", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}