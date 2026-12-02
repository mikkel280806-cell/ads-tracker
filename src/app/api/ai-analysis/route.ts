import { NextResponse } from "next/server";
import { enrichAndPersistAd, isGeminiConfigured } from "@/lib/ai-enrichment";
import { invalidateMcpCache, loadAdByIdOrExternalId } from "@/lib/mcp/data";
import type { Ad } from "@/lib/types";

export const maxDuration = 60;

interface AiAnalysisRequestBody {
  adId?: string;
  ad?: Ad;
  force?: boolean;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as AiAnalysisRequestBody;
    const adId = typeof body.adId === "string" ? body.adId.trim() : "";
    const force = Boolean(body.force);

    let targetAd: Ad | null = null;
    if (adId) {
      targetAd = await loadAdByIdOrExternalId(adId);
    }
    if (!targetAd && body.ad && typeof body.ad === "object" && body.ad.id) {
      targetAd = body.ad;
    }

    if (!targetAd) {
      if (!adId) {
        return NextResponse.json(
          {
            ok: false,
            configured: isGeminiConfigured(),
            message: "Angiv adId eller ad-objekt i request body.",
          },
          { status: 400 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          configured: isGeminiConfigured(),
          message: `Annonce ikke fundet for ID "${adId}".`,
        },
        { status: 404 }
      );
    }

    const result = await enrichAndPersistAd(targetAd, { force });

    if (result.ok && !result.cached) {
      invalidateMcpCache();
    }

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error("POST /api/ai-analysis error:", err);
    return NextResponse.json(
      {
        ok: false,
        configured: isGeminiConfigured(),
        cached: false,
        message:
          err instanceof Error
            ? err.message
            : "AI-analysen fejlede uventet. Prøv igen om lidt.",
      },
      { status: 500 }
    );
  }
}
