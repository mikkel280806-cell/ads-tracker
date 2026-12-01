import { NextRequest, NextResponse } from "next/server";
import type { MarketCode } from "@/lib/types";
import { scoutBrand } from "@/lib/brand-scouter";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      query?: string;
      fetchAds?: boolean;
      market?: MarketCode;
      companyNameOverride?: string;
    };

    const result = await scoutBrand({
      query: body.query || "",
      fetchAds: body.fetchAds,
      market: body.market,
      companyNameOverride: body.companyNameOverride,
    });

    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error("/api/brand-lookup error:", err);
    return NextResponse.json(
      { ok: false, error: "Kunne ikke scrape shoppen lige nu." },
      { status: 500 }
    );
  }
}
