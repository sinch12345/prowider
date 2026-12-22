import { NextResponse } from "next/server";
import { getChangeSignature } from "@/lib/changes";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ version: await getChangeSignature() });
}