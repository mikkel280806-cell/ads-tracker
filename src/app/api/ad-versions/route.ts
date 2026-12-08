import { NextRequest, NextResponse } from "next/server";
import type { Ad, AdVersion } from "@/lib/types";
import { getSupabaseServerClient } from "@/lib/supabase";
import { archiveAdMedia, isPermanentMediaUrl } from "@/lib/media-vault";
import {
  extractAdVersionsFromSnapshot,
  fetchSingleMetaAdViaApify,
  type CuriousCoderMetaAdItem,
} from "@/lib/apify-meta";
import { fetchSingleMetaAd } from "@/lib/scrapecreators";

export const maxDuration = 60;

interface AdVersionsApiResult {
  ok: boolean;
  cached?: boolean;
  fetched?: boolean;
  retryable?: boolean;
  versions?: AdVersion[];
  ad?: Ad;
  error?: string;
}

const inFlight = new Map<string, Promise<AdVersionsApiResult>>();

async function resolveAndCacheAdVersions(
  targetAd: Ad,
  externalId: string
): Promise<AdVersionsApiResult> {
  const apifyRes = await fetchSingleMetaAdViaApify(externalId);
  let rawItem: CuriousCoderMetaAdItem | null =
    apifyRes.status === "found" ? apifyRes.item : null;

  if (!rawItem && process.env.SCRAPECREATORS_API_KEY) {
    const scRaw = await fetchSingleMetaAd(externalId);
    if (scRaw && typeof scRaw === "object" && "snapshot" in scRaw) {
      rawItem = scRaw as CuriousCoderMetaAdItem;
    }
  }

  const supabase = getSupabaseServerClient();

  if (!rawItem) {
    if (apifyRes.status === "not_found") {
      const checkedAd: Ad = {
        ...targetAd,
        ad_versions_checked: true,
      };
      if (supabase) {
        await supabase
          .from("adtrack_ads")
          .update({
            payload: checkedAd,
            updated_at: new Date().toISOString(),
          })
          .eq("id", checkedAd.id);
      }
      return {
        ok: true,
        cached: false,
        fetched: true,
        versions: [],
        ad: checkedAd,
      };
    }

    return {
      ok: false,
      retryable: true,
      error: "Kunne ikke hente versioner fra Meta lige nu.",
    };
  }

  const versions = extractAdVersionsFromSnapshot(rawItem.snapshot);

  if (versions && versions.length >= 2) {
    const adWithVersions: Ad = {
      ...targetAd,
      ad_versions: versions,
      ad_versions_checked: true,
    };

    const { ad: archivedAd } = await archiveAdMedia(adWithVersions, {
      includeVideo: true,
    });

    // Safety guard: never regress version 0 to a temporary URL if the ad's primary media is already permanent
    if (
      Array.isArray(archivedAd.ad_versions) &&
      archivedAd.ad_versions.length > 0
    ) {
      const v0 = archivedAd.ad_versions[0];
      const nextV0 = { ...v0 };
      if (
        !isPermanentMediaUrl(nextV0.media_url) &&
        isPermanentMediaUrl(targetAd.media_url) &&
        nextV0.media_type === targetAd.media_type
      ) {
        nextV0.media_url = targetAd.media_url;
      }
      if (
        !isPermanentMediaUrl(nextV0.thumbnail_url) &&
        isPermanentMediaUrl(targetAd.thumbnail_url)
      ) {
        nextV0.thumbnail_url = targetAd.thumbnail_url;
      }
      archivedAd.ad_versions = [nextV0, ...archivedAd.ad_versions.slice(1)];
    }

    if (supabase) {
      await supabase
        .from("adtrack_ads")
        .update({
          payload: archivedAd,
          updated_at: new Date().toISOString(),
        })
        .eq("id", archivedAd.id);
    }

    return {
      ok: true,
      cached: false,
      fetched: true,
      versions: archivedAd.ad_versions || [],
      ad: archivedAd,
    };
  }

  const checkedAd: Ad = {
    ...targetAd,
    ad_versions_checked: true,
  };

  if (supabase) {
    await supabase
      .from("adtrack_ads")
      .update({
        payload: checkedAd,
        updated_at: new Date().toISOString(),
      })
      .eq("id", checkedAd.id);
  }

  return {
    ok: true,
    cached: false,
    fetched: true,
    versions: [],
    ad: checkedAd,
  };
}

/**
 * On-demand Meta DCO / multi-version creative fetcher & permanent archiver.
 * Looks up a single ad in Meta Ad Library, extracts its creative/copy versions,
 * mirrors all version media permanently into R2 / Supabase Storage, and persists
 * `ad_versions` + `ad_versions_checked` onto the Supabase row.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      adId?: string;
      externalAdId?: string;
      ad?: Ad;
      force?: boolean;
    };

    const supabase = getSupabaseServerClient();
    const lookupId = body.adId || body.ad?.id;
    let targetAd: Ad | null = null;

    if (lookupId && supabase) {
      const { data } = await supabase
        .from("adtrack_ads")
        .select("payload")
        .eq("id", lookupId)
        .maybeSingle();
      if (data?.payload) targetAd = data.payload as Ad;
    }

    if (!targetAd && body.ad) {
      targetAd = body.ad;
    }

    if (!targetAd) {
      return NextResponse.json(
        { ok: false, error: "Annonce ikke fundet." },
        { status: 404 }
      );
    }

    if (
      !body.force &&
      ((Array.isArray(targetAd.ad_versions) &&
        targetAd.ad_versions.length >= 2) ||
        targetAd.ad_versions_checked === true)
    ) {
      return NextResponse.json({
        ok: true,
        cached: true,
        versions: targetAd.ad_versions || [],
        ad: targetAd,
      });
    }

    const externalId = (
      body.externalAdId ||
      targetAd.external_ad_id ||
      targetAd.id.replace(/^meta-/, "")
    ).trim();

    if (!/^\d{5,}$/.test(externalId)) {
      return NextResponse.json({
        ok: true,
        cached: false,
        versions: [],
        ad: targetAd,
      });
    }

    let pending = inFlight.get(externalId);
    if (!pending) {
      pending = resolveAndCacheAdVersions(targetAd, externalId).finally(() => {
        inFlight.delete(externalId);
      });
      inFlight.set(externalId, pending);
    }

    const result = await pending;
    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/ad-versions error:", err);
    return NextResponse.json(
      {
        ok: false,
        retryable: true,
        error:
          err instanceof Error
            ? err.message
            : "Kunne ikke hente annonceversioner.",
      },
      { status: 500 }
    );
  }
}
