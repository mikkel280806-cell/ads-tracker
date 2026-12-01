import { NextRequest, NextResponse } from "next/server";
import { importAdsFromUrls } from "@/lib/ad-importer";
import type { Ad, MediaType } from "@/lib/types";

interface ImportBody {
  urls?: string[];
  url?: string;
  board_ids?: string[];
  manual?: {
    brand_name: string;
    brand_handle?: string;
    headline?: string;
    primary_text?: string;
    cta_text?: string;
    landing_page_url?: string;
    media_type?: MediaType;
    media_url?: string;
    ai_angle?: string;
    user_notes?: string;
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as ImportBody;
    const boardIds = body.board_ids || [];

    if (body.manual) {
      const id = crypto.randomUUID();
      const brandName = body.manual.brand_name?.trim() || "Eget Brand";
      const initials = brandName
        .split(/\s+/)
        .map((w: string) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

      const ad: Ad = {
        id,
        brand_id: `brand-${brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        brand_name: brandName,
        brand_handle:
          body.manual.brand_handle || `@${brandName.toLowerCase().replace(/\s+/g, "")}`,
        brand_avatar_initials: initials || "AD",
        brand_avatar_color: "#0027eb",
        market: "US",
        source_type: "manual",
        source_url: body.manual.landing_page_url || "",
        media_type: body.manual.media_type || "image",
        media_url: body.manual.media_url || "",
        thumbnail_url: body.manual.media_url || "",
        aspect_ratio: body.manual.media_type === "video" ? "3:4" : "1:1",
        primary_text: body.manual.primary_text || "",
        headline: body.manual.headline || brandName,
        cta_text: body.manual.cta_text || "Shop now",
        landing_page_url: body.manual.landing_page_url || "",
        is_active: true,
        started_running_at: new Date().toISOString(),
        platforms: ["Instagram"],
        status: "ready",
        ai_angle: body.manual.ai_angle || undefined,
        ai_format: body.manual.media_type === "video" ? "Video" : "Static",
        tags: ["upload"],
        board_ids: boardIds,
        user_notes: body.manual.user_notes || "",
        is_favorite: false,
        created_at: new Date().toISOString(),
      };

      return NextResponse.json({ ok: true, ads: [ad] });
    }

    const rawList = [...(body.urls || []), ...(body.url ? [body.url] : [])]
      .map((u) => u.trim())
      .filter(Boolean);

    if (rawList.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "Indsæt mindst ét Instagram-, Meta Ad Library- eller webshop-link.",
        },
        { status: 400 }
      );
    }

    const result = await importAdsFromUrls(rawList, boardIds);
    return NextResponse.json({
      ok: true,
      scrapedLive: result.scrapedLive,
      ads: result.ads,
    });
  } catch (err) {
    console.error("/api/import error:", err);
    return NextResponse.json(
      { ok: false, error: "Kunne ikke importere linket." },
      { status: 500 }
    );
  }
}
