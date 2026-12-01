import { NextRequest, NextResponse } from "next/server";
import { fetchDomainTraffic } from "@/lib/traffic-lookup";

export async function GET(request: NextRequest) {
  const rawDomain = request.nextUrl.searchParams.get("domain")?.trim() || "";
  const result = await fetchDomainTraffic(rawDomain);
  const { status, ...payload } = result;
  return NextResponse.json(payload, status ? { status } : undefined);
}
