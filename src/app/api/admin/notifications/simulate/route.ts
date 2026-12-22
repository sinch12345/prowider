import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/adminAuth";
import { setSetting } from "@/lib/settings";
import { SIMULATE_FAILURE_KEY } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!isAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { enabled?: unknown } = {};
  try {
    body = await req.json();
  } catch {}
  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "Body must be {\"enabled\": true|false}" }, { status: 400 });
  }
  await setSetting(SIMULATE_FAILURE_KEY, String(body.enabled));
  return NextResponse.json({ simulateFailure: body.enabled });
}