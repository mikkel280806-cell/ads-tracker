import type { Ad, CarouselCard, DisplayFormat, MarketCode, MediaType } from "./types";
import {
  extractAdVersionsFromSnapshot,
  fetchCompanyActiveAdsViaApify,
} from "./apify-meta";
import { dedupeAds } from "./url-parser";
import {
  cleanLandingUrl,
  extractHookAndCategory,
  normalizeLandingPath,
} from "./shop-scraper";

const SC_BASE = "https://api.scrapecreators.com";

function getApiKey(): string | null {
  return process.env.SCRAPECREATORS_API_KEY || null;
}

export interface MetaCompanyMatch {
  page_id: string;
  name: string;
  category?: string;
  image_uri?: string;
  likes?: number;
  ig_username?: string;
  ig_followers?: number;
  page_alias?: string;
}

export interface CompanyAdsResponse {
  totalActiveAds?: number;
  pageId?: string;
  pageName?: string;
  pageLikes?: number;
  pageProfilePicture?: string;
  pageProfileUri?: string;
  pageCategory?: string;
  ads: Ad[];
}

export async function searchCompanyMetaPage(
  query: string,
  hints?: { igUsername?: string; fbAlias?: string; domainSlug?: string }
): Promise<MetaCompanyMatch | null> {
  const apiKey = getApiKey();
  if (!apiKey || !query.trim()) return null;

  try {
    const res = await fetch(
      `${SC_BASE}/v1/facebook/adLibrary/search/companies?query=${encodeURIComponent(
        query.trim()
      )}`,
      {
        headers: { "x-api-key": apiKey },
        cache: "no-store",
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const list: MetaCompanyMatch[] = Array.isArray(data?.searchResults)
      ? data.searchResults
      : [];
    if (list.length === 0) return null;

    const active = list.filter(
      (item) => !(item as { page_is_deleted?: boolean }).page_is_deleted
    );
    const pool = active.length > 0 ? active : list;

    const igTarget = hints?.igUsername?.toLowerCase().replace(/^@/, "");
    const fbTarget = hints?.fbAlias?.toLowerCase();
    const slugTarget = hints?.domainSlug?.toLowerCase();

    const scoreMatch = (item: MetaCompanyMatch): number => {
      let score = 0;
      const ig = (item.ig_username || "").toLowerCase();
      const alias = (item.page_alias || "").toLowerCase();
      const name = (item.name || "").toLowerCase();

      if (igTarget && ig && ig === igTarget) score += 1_000_000_000;
      if (fbTarget && alias && alias === fbTarget) score += 900_000_000;
      if (slugTarget && (ig.includes(slugTarget) || alias.includes(slugTarget))) {
        score += 500_000_000;
      }
      if (slugTarget && name.replace(/[^a-z0-9]/g, "").includes(slugTarget)) {
        score += 100_000_000;
      }
      return score + (item.ig_followers || item.likes || 0);
    };

    pool.sort((a, b) => scoreMatch(b) - scoreMatch(a));
    return pool[0] || null;
  } catch (err) {
    console.error("ScrapeCreators searchCompanyMetaPage failed:", err);
    return null;
  }
}

function mapDisplayFormat(
  rawFormat: unknown,
  mediaType: MediaType,
  cardsCount: number
): DisplayFormat {
  const upper = typeof rawFormat === "string" ? rawFormat.toUpperCase() : "";
  if (upper === "DCO" || upper === "DPA") return "DCO";
  if (upper === "VIDEO") return "VIDEO";
  if (upper === "IMAGE") return "IMAGE";
  if (upper === "CAROUSEL" || upper === "MULTI_IMAGES" || cardsCount > 1)
    return "CAROUSEL";
  if (mediaType === "video") return "VIDEO";
  if (mediaType === "carousel") return "CAROUSEL";
  if (mediaType === "image") return "IMAGE";
  return "OTHER";
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapScrapeCreatorsAd(
  raw: any,
  brandId: string,
  fallbackBrand: {
    name: string;
    handle: string;
    initials: string;
    color: string;
    logoUrl?: string;
    liveAdsCount?: number;
    market?: MarketCode;
    productImagesByHandle?: Record<string, string>;
    defaultFallbackImage?: string;
  }
): Ad {
  const snap = raw?.snapshot || {};
  const cards = Array.isArray(snap.cards) ? snap.cards : [];
  const firstCard = cards.length > 0 ? cards[0] : null;
  const videos = Array.isArray(snap.videos) ? snap.videos : [];
  const extraVideos = Array.isArray(snap.extra_videos) ? snap.extra_videos : [];
  const firstVideo = videos.length > 0 ? videos[0] : null;
  const firstImage =
    Array.isArray(snap.images) && snap.images.length > 0
      ? snap.images[0]
      : null;

  const rawFmt =
    typeof snap.display_format === "string"
      ? snap.display_format.toUpperCase()
      : "";
  const isDco = rawFmt === "DCO" || rawFmt === "DPA";
  const isCarouselFormat =
    !isDco &&
    (rawFmt === "CAROUSEL" || rawFmt === "MULTI_IMAGES" || cards.length > 1);

  const anyVideoObj =
    videos.find((v: any) => v?.video_hd_url || v?.video_sd_url) ||
    extraVideos.find((v: any) => v?.video_hd_url || v?.video_sd_url) ||
    (!isCarouselFormat
      ? cards.find((c: any) => c?.video_hd_url || c?.video_sd_url)
      : null);

  const videoUrl: string =
    anyVideoObj?.video_hd_url ||
    anyVideoObj?.video_sd_url ||
    "";

  const imageUrl: string =
    anyVideoObj?.video_preview_image_url ||
    firstVideo?.video_preview_image_url ||
    firstCard?.video_preview_image_url ||
    firstImage?.original_image_url ||
    firstImage?.resized_image_url ||
    firstCard?.original_image_url ||
    firstCard?.resized_image_url ||
    "";

  const seenCardMedia = new Set<string>();
  const extractedCarouselCards: CarouselCard[] = [];
  if (isCarouselFormat && cards.length >= 2) {
    for (const c of cards) {
      const cVid = c.video_hd_url || c.video_sd_url || "";
      const cImg =
        c.original_image_url ||
        c.resized_image_url ||
        c.video_preview_image_url ||
        "";
      const primary = cVid || cImg;
      if (!primary || seenCardMedia.has(primary)) continue;
      seenCardMedia.add(primary);
      extractedCarouselCards.push({
        media_type: cVid ? "video" : "image",
        media_url: primary,
        thumbnail_url: cImg || primary,
        headline:
          typeof c.title === "string"
            ? c.title.replace(/\{\{[^}]+\}\}/g, "").trim() || undefined
            : undefined,
        body:
          typeof c.body === "string"
            ? c.body.replace(/\{\{[^}]+\}\}/g, "").trim() || undefined
            : undefined,
        link_description:
          typeof (c.link_description || c.caption) === "string"
            ? String(c.link_description || c.caption)
                .replace(/\{\{[^}]+\}\}/g, "")
                .trim() || undefined
            : undefined,
        cta_text: typeof c.cta_text === "string" ? c.cta_text.trim() || undefined : undefined,
        landing_page_url: c.link_url
          ? cleanLandingUrl(c.link_url) || c.link_url
          : undefined,
      });
      if (extractedCarouselCards.length >= 10) break;
    }
  }
  const carouselCards =
    extractedCarouselCards.length >= 2 ? extractedCarouselCards : undefined;
  const adVersions = !carouselCards
    ? extractAdVersionsFromSnapshot(snap)
    : undefined;

  const mediaType: MediaType = carouselCards
    ? "carousel"
    : videoUrl
      ? "video"
      : "image";

  const displayFormat = mapDisplayFormat(
    snap.display_format,
    mediaType,
    isDco ? 0 : cards.length
  );

  const archiveId = String(
    raw?.ad_archive_id || raw?.id || crypto.randomUUID()
  );
  const pageName = snap.page_name || raw?.page_name || fallbackBrand.name;
  const startUnix = raw?.start_date;
  const startedAt =
    typeof startUnix === "number"
      ? new Date(startUnix * 1000).toISOString()
      : typeof startUnix === "string" && startUnix
        ? new Date(startUnix).toISOString()
        : new Date().toISOString();

  const euReach: number | undefined =
    raw?.aaa_info?.eu_total_reach ||
    raw?.eu_total_reach ||
    (typeof raw?.reach_estimate === "number" ? raw.reach_estimate : undefined);

  const activeDays = Math.max(
    1,
    Math.floor(
      (Date.now() - new Date(startedAt).getTime()) / (1000 * 60 * 60 * 24)
    )
  );

  const estimatedSpend = euReach ? Math.round((euReach / 1000) * 9) : undefined;
  const dailySpend = estimatedSpend
    ? Math.max(1, Math.round(estimatedSpend / activeDays))
    : undefined;

  const rawBody: string =
    snap?.body?.text ||
    firstCard?.body ||
    snap?.body?.markup?.__html?.replace(/<[^>]+>/g, " ").trim() ||
    "";
  const primaryText = rawBody.replace(/\{\{product\.[^}]+\}\}/gi, "").trim();

  const rawHeadline: string =
    snap?.title ||
    firstCard?.title ||
    snap?.link_description ||
    firstCard?.link_description ||
    pageName;
  const headline =
    rawHeadline.replace(/\{\{product\.[^}]+\}\}/gi, "").trim() || pageName;

  const linkDescription: string | undefined =
    (snap?.link_description || firstCard?.link_description || "")
      .replace(/\{\{product\.[^}]+\}\}/gi, "")
      .trim() || undefined;

  const ctaText = snap?.cta_text || firstCard?.cta_text || "Shop now";
  const rawLandingUrl = snap?.link_url || firstCard?.link_url || "";
  const landingUrl = cleanLandingUrl(rawLandingUrl);
  const landingPath = normalizeLandingPath(landingUrl);

  // Match permanent Shopify product image as resilient fallback
  let matchedFallback = fallbackBrand.defaultFallbackImage;
  const handleMatch = landingPath.match(/\/products\/([^/?#]+)/i);
  if (handleMatch?.[1] && fallbackBrand.productImagesByHandle) {
    const slug = handleMatch[1].toLowerCase();
    if (fallbackBrand.productImagesByHandle[slug]) {
      matchedFallback = fallbackBrand.productImagesByHandle[slug];
    }
  }

  const { hook, category: hookCategory } = extractHookAndCategory(
    primaryText || headline
  );

  const platformsRaw: string[] = Array.isArray(raw?.publisher_platform)
    ? raw.publisher_platform
    : ["Facebook", "Instagram"];
  const platforms = platformsRaw.map(
    (p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()
  );

  const duplicatedCount =
    typeof raw?.collation_count === "number" && raw.collation_count > 1
      ? raw.collation_count
      : undefined;

  return {
    id: `meta-${archiveId}`,
    brand_id: brandId,
    brand_name: pageName,
    brand_handle: fallbackBrand.handle,
    brand_avatar_initials: fallbackBrand.initials,
    brand_avatar_color: fallbackBrand.color,
    brand_logo_url: snap.page_profile_picture_url || fallbackBrand.logoUrl,
    brand_live_ads: fallbackBrand.liveAdsCount,
    market: fallbackBrand.market || "US",
    source_type: "meta_ad_library",
    source_url: `https://www.facebook.com/ads/library/?id=${archiveId}`,
    external_ad_id: archiveId,
    media_type: mediaType,
    display_format: displayFormat,
    media_url: videoUrl || imageUrl || matchedFallback || "",
    thumbnail_url: imageUrl || matchedFallback || videoUrl || "",
    fallback_image_url: matchedFallback,
    carousel_cards: carouselCards,
    ad_versions: adVersions,
    ad_versions_checked: true,
    aspect_ratio: mediaType === "video" ? "3:4" : "1:1",
    primary_text: primaryText,
    extracted_hook: hook,
    hook_category: hookCategory,
    headline,
    link_description: linkDescription,
    cta_text: ctaText,
    landing_page_url: landingUrl,
    landing_page_path: landingPath,
    is_active: raw?.is_active ?? true,
    started_running_at: startedAt,
    eu_reach: euReach,
    estimated_spend: estimatedSpend,
    daily_spend: dailySpend,
    duplicated_count: duplicatedCount,
    platforms,
    status: "ready",
    ai_hook_verbal: hook || undefined,
    ai_angle: hookCategory,
    ai_format:
      displayFormat === "DCO"
        ? "DCO / Dynamic"
        : mediaType === "video"
          ? "Meta Video"
          : mediaType === "carousel"
            ? "Carousel"
            : "Static",
    tags: [
      "meta-ad-library",
      ...(duplicatedCount && duplicatedCount >= 3 ? ["scaled"] : []),
      ...(hookCategory ? [hookCategory.toLowerCase().replace(/\s+&\s+/g, "-")] : []),
    ],
    board_ids: [],
    user_notes: "",
    is_favorite: false,
    created_at: new Date().toISOString(),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function fetchCompanyActiveAds(
  opts: {
    pageId?: string;
    companyName?: string;
    brandId: string;
    fallbackBrand: {
      name: string;
      handle: string;
      initials: string;
      color: string;
      logoUrl?: string;
      market?: MarketCode;
      productImagesByHandle?: Record<string, string>;
      defaultFallbackImage?: string;
    };
    limit?: number;
  }
): Promise<CompanyAdsResponse> {
  const apiKey = getApiKey();
  if (!apiKey) {
    return fetchCompanyActiveAdsViaApify(opts);
  }

  const queryParam = opts.pageId
    ? `pageId=${encodeURIComponent(opts.pageId)}`
    : opts.companyName
      ? `companyName=${encodeURIComponent(opts.companyName)}`
      : null;

  if (!queryParam) return { ads: [] };

  try {
    const limit = opts.limit ?? 300;
    const maxPages = Math.min(15, Math.max(1, Math.ceil(limit / 25) + 1));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allRaw: any[] = [];
    const seenIds = new Set<string>();
    let totalActiveAds: number | undefined;
    let cursor: string | null = null;
    let scrapeCreatorsErrored = false;

    for (let page = 0; page < maxPages && allRaw.length < limit; page++) {
      const cursorParam: string = cursor
        ? `&cursor=${encodeURIComponent(cursor)}`
        : "";
      const res: Response = await fetch(
        `${SC_BASE}/v1/facebook/adLibrary/company/ads?${queryParam}&status=ACTIVE&trim=true${cursorParam}`,
        {
          headers: { "x-api-key": apiKey },
          cache: "no-store",
        }
      );
      if (!res.ok) {
        scrapeCreatorsErrored = true;
        break;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await res.json();
      if (data?.success === false || data?.credits_remaining === 0) {
        scrapeCreatorsErrored = true;
      }
      const pageResults = Array.isArray(data?.results) ? data.results : [];
      if (totalActiveAds === undefined && typeof data?.searchResultsCount === "number") {
        totalActiveAds = data.searchResultsCount;
      }

      let addedThisPage = 0;
      for (const item of pageResults) {
        const key = String(item?.ad_archive_id || item?.adArchiveID || item?.id || "");
        if (key && seenIds.has(key)) continue;
        if (key) seenIds.add(key);
        allRaw.push(item);
        addedThisPage++;
        if (allRaw.length >= limit) break;
      }

      const nextCursor: string | null =
        typeof data?.cursor === "string" && data.cursor.trim().length > 0
          ? data.cursor.trim()
          : null;
      if (!nextCursor || nextCursor === cursor || addedThisPage === 0) break;
      cursor = nextCursor;
    }

    if (
      (allRaw.length === 0 || scrapeCreatorsErrored) &&
      process.env.APIFY_API_TOKEN
    ) {
      const apifyResult = await fetchCompanyActiveAdsViaApify(opts);
      if (apifyResult.ads.length > allRaw.length) return apifyResult;
    }

    if (totalActiveAds === undefined && allRaw.length > 0) {
      totalActiveAds = allRaw.length;
    }

    const first = allRaw[0];
    const snap = first?.snapshot || {};

    const rawMapped = allRaw.slice(0, limit).map((item: unknown) =>
      mapScrapeCreatorsAd(item, opts.brandId, {
        ...opts.fallbackBrand,
        liveAdsCount: totalActiveAds,
      })
    );
    const ads = dedupeAds(
      rawMapped.filter((a) => Boolean(a.media_url || a.thumbnail_url || a.fallback_image_url))
    );

    return {
      totalActiveAds,
      pageId: first?.page_id ? String(first.page_id) : opts.pageId,
      pageName: snap?.page_name || first?.page_name,
      pageLikes:
        typeof snap?.page_like_count === "number"
          ? snap.page_like_count
          : undefined,
      pageProfilePicture: snap?.page_profile_picture_url,
      pageProfileUri: snap?.page_profile_uri,
      pageCategory: Array.isArray(snap?.page_categories)
        ? snap.page_categories[0]
        : undefined,
      ads,
    };
  } catch (err) {
    console.error("ScrapeCreators fetchCompanyActiveAds failed:", err);
    if (process.env.APIFY_API_TOKEN) {
      return fetchCompanyActiveAdsViaApify(opts);
    }
    return { ads: [] };
  }
}

export async function fetchSingleMetaAd(adId: string) {
  const apiKey = getApiKey();
  if (!apiKey || !adId) return null;

  try {
    const res = await fetch(
      `${SC_BASE}/v1/facebook/adLibrary/ad?id=${encodeURIComponent(adId)}`,
      { headers: { "x-api-key": apiKey }, cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.ad || data;
  } catch (err) {
    console.error("ScrapeCreators fetchSingleMetaAd failed:", err);
    return null;
  }
}

export async function fetchInstagramPost(url: string) {
  const apiKey = getApiKey();
  if (!apiKey || !url) return null;

  try {
    const res = await fetch(
      `${SC_BASE}/v1/instagram/post?url=${encodeURIComponent(url)}`,
      { headers: { "x-api-key": apiKey }, cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.data?.xdt_shortcode_media || data?.data || data;
  } catch (err) {
    console.error("ScrapeCreators fetchInstagramPost failed:", err);
    return null;
  }
}
