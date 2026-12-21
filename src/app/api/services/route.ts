import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const services = await prisma.service.findMany({
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  return NextResponse.json({ services });
}