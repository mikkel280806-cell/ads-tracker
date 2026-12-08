import { NextResponse } from "next/server";
import { hybridAiSearchAds, isGeminiConfigured } from "@/lib/ai-enrichment";
import { resolveBrand } from "@/lib/mcp/data";

export const maxDuration = 30;

interface AiSearchRequestBody {
  query?: string;
  brandId?: string;
  brand?: string;
  market?: string;
  mediaType?: string;
  creativeFormat?: string;
  funnelStage?: string;
  awarenessLevel?: string;
  minActiveDays?: number;
  limit?: number;
  offset?: number;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as AiSearchRequestBody;
    const query = typeof body.query === "string" ? body.query.trim() : "";

    if (!query) {
      return NextResponse.json(
        {
          ok: true,
          mode: "fts_fallback",
          totalMatched: 0,
          ads: [],
          configured: isGeminiConfigured(),
          embeddedCount: 0,
          query: "",
        },
        { status: 200 }
      );
    }

    let resolvedBrandId =
      typeof body.brandId === "string" && body.brandId.trim() && body.brandId !== "all"
        ? body.brandId.trim()
        : null;
    let brandQuery: string | null = null;

    if (!resolvedBrandId && typeof body.brand === "string" && body.brand.trim() && body.brand !== "all") {
      const resolved = await resolveBrand(body.brand.trim());
      if (resolved) {
        resolvedBrandId = resolved.id;
      } else {
        brandQuery = body.brand.trim();
      }
    }

    const result = await hybridAiSearchAds({
      query,
      brandId: resolvedBrandId,
      brandQuery,
      market: body.market ?? null,
      mediaType: body.mediaType ?? null,
      creativeFormat: body.creativeFormat ?? null,
      funnelStage: body.funnelStage ?? null,
      awarenessLevel: body.awarenessLevel ?? null,
      minActiveDays:
        typeof body.minActiveDays === "number" && Number.isFinite(body.minActiveDays)
          ? body.minActiveDays
          : null,
      limit: typeof body.limit === "number" && Number.isFinite(body.limit) ? body.limit : 48,
      offset: typeof body.offset === "number" && Number.isFinite(body.offset) ? body.offset : 0,
    });

    return NextResponse.json(
      {
        ok: result.ok,
        mode: result.mode,
        totalMatched: result.totalMatched,
        ads: result.ads,
        configured: result.configured,
        embeddedCount: result.embeddedCount,
        query: result.query,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/ai-search error:", err);
    return NextResponse.json(
      {
        ok: false,
        mode: "fts_fallback",
        totalMatched: 0,
        ads: [],
        configured: isGeminiConfigured(),
        embeddedCount: 0,
        message: err instanceof Error ? err.message : "AI-søgning fejlede uventet.",
      },
      { status: 500 }
    );
  }
}
