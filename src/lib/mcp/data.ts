import { getSupabaseServerClient } from "@/lib/supabase";
import { SEED_ADS, SEED_BRANDS } from "@/lib/seed-data";
import { dedupeAds, getActiveDays, isDedicatedLandingPage } from "@/lib/url-parser";
import { buildAdRankIndex, sortAdsForExplore, type AdRankingMeta } from "@/lib/ad-ranking";
import {
  adMatchesAgeBucket,
  analyzeShopOfferStrategy,
  estimateShopRevenueSummary,
  getAdSpendDkk,
  summarizeAdAudience,
  summarizeAdsAudience,
} from "@/lib/audience-insights";
import { toMcpSafeImageUrl } from "@/lib/mcp/media";
import type { Ad, Board, Brand, MarketCode } from "@/lib/types";

export const CUSTOM_MEDIA_BRAND_ID = "custom-media";

const CACHE_TTL_MS = 30_000;

interface TtlEntry<T> {
  value: T;
  expiresAt: number;
}

const mcpCache: {
  brands?: TtlEntry<Brand[]>;
  ads?: TtlEntry<Ad[]>;
  folders?: TtlEntry<Board[]>;
  brandAds: Map<string, TtlEntry<Ad[]>>;
} = {
  brandAds: new Map(),
};

const inFlight: {
  brands?: Promise<Brand[]>;
  ads?: Promise<Ad[]>;
  folders?: Promise<Board[]>;
  brandAds: Map<string, Promise<Ad[]>>;
} = {
  brandAds: new Map(),
};

export function invalidateMcpCache() {
  mcpCache.brands = undefined;
  mcpCache.ads = undefined;
  mcpCache.folders = undefined;
  mcpCache.brandAds.clear();
  inFlight.brands = undefined;
  inFlight.ads = undefined;
  inFlight.folders = undefined;
  inFlight.brandAds.clear();
}

export function getCachedAllAds(): Ad[] | null {
  if (mcpCache.ads && mcpCache.ads.expiresAt > Date.now()) {
    return mcpCache.ads.value;
  }
  return null;
}

export function isCustomMediaAd(ad: Ad): boolean {
  return (
    ad.source_type === "manual" ||
    ad.source_type === "instagram" ||
    ad.brand_id === "custom-upload" ||
    ad.brand_id === CUSTOM_MEDIA_BRAND_ID ||
    ad.brand_id.startsWith("ig-") ||
    (Array.isArray(ad.tags) &&
      (ad.tags.includes("custom-upload") || ad.tags.includes("custom-import")))
  );
}

export function toBrandRow(brand: Brand) {
  return {
    id: brand.id,
    name: brand.name,
    market: brand.market || "US",
    website_url: brand.website_url || "",
    meta_page_id: brand.meta_page_id || null,
    is_shopify: Boolean(brand.is_shopify),
    active_ads_count: brand.active_ads_count ?? 0,
    monthly_visits: brand.monthly_visits ?? 0,
    products_count: brand.products_count ?? 0,
    pixels: brand.pixels || [],
    shopify_apps: brand.shopify_apps || [],
    folder_ids: brand.folder_ids || [],
    payload: brand,
    last_synced_at: brand.last_synced_at || new Date().toISOString(),
  };
}

export function toAdRow(ad: Ad) {
  const safeBrandId = isCustomMediaAd(ad) ? CUSTOM_MEDIA_BRAND_ID : ad.brand_id;
  return {
    id: ad.id,
    brand_id: safeBrandId,
    brand_name: ad.brand_name,
    market: ad.market || "US",
    media_type: ad.media_type,
    display_format: ad.display_format || null,
    headline: ad.headline || "",
    primary_text: ad.primary_text || "",
    extracted_hook: ad.extracted_hook || "",
    hook_category: ad.hook_category || null,
    landing_page_url: ad.landing_page_url || "",
    landing_page_path: ad.landing_page_path || "/",
    is_active: ad.is_active ?? true,
    started_running_at: ad.started_running_at || new Date().toISOString(),
    duplicated_count: ad.duplicated_count ?? null,
    board_ids: ad.board_ids || [],
    user_notes: ad.user_notes || "",
    payload: { ...ad, brand_id: safeBrandId },
  };
}

export function toFolderRow(board: Board) {
  return {
    id: board.id,
    name: board.name,
    description: board.description || "",
    accent_color: board.accent_color || "#0027eb",
    created_at: board.created_at || new Date().toISOString(),
  };
}

export async function ensureCustomMediaBrand() {
  const supabase = getSupabaseServerClient();
  if (!supabase) return;
  await supabase.from("adtrack_brands").upsert(
    {
      id: CUSTOM_MEDIA_BRAND_ID,
      name: "Custom Media",
      market: "DK",
      website_url: "",
      meta_page_id: null,
      is_shopify: false,
      active_ads_count: 0,
      monthly_visits: 0,
      products_count: 0,
      pixels: [],
      shopify_apps: [],
      folder_ids: [],
      payload: {
        id: CUSTOM_MEDIA_BRAND_ID,
        name: "Custom Media",
        handle: "@custom",
        avatar_initials: "CM",
        avatar_color: "#0F172A",
        website_url: "",
        category: "System",
        market: "DK",
        is_shopify: false,
        is_tracked: false,
        last_synced_at: new Date().toISOString(),
      },
      last_synced_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function loadAllBrands(): Promise<Brand[]> {
  if (mcpCache.brands && mcpCache.brands.expiresAt > Date.now()) {
    return mcpCache.brands.value;
  }
  if (inFlight.brands) {
    return inFlight.brands;
  }

  const promise = (async () => {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      const seed = SEED_BRANDS.filter(
        (b) => b.id !== CUSTOM_MEDIA_BRAND_ID && b.is_tracked !== false
      );
      mcpCache.brands = { value: seed, expiresAt: Date.now() + CACHE_TTL_MS };
      return seed;
    }

    let res = await supabase
      .from("adtrack_brands")
      .select("payload")
      .order("active_ads_count", { ascending: false });

    if (res.error || !res.data) {
      await sleep(200);
      res = await supabase
        .from("adtrack_brands")
        .select("payload")
        .order("active_ads_count", { ascending: false });
    }

    if (res.error || !res.data) {
      // Return fallback without caching an error response
      return SEED_BRANDS.filter(
        (b) => b.id !== CUSTOM_MEDIA_BRAND_ID && b.is_tracked !== false
      );
    }

    const result = res.data
      .map((r) => r.payload as Brand)
      .filter((b) => b && b.id !== CUSTOM_MEDIA_BRAND_ID && b.is_tracked !== false);

    mcpCache.brands = { value: result, expiresAt: Date.now() + CACHE_TTL_MS };
    return result;
  })().finally(() => {
    if (inFlight.brands === promise) inFlight.brands = undefined;
  });

  inFlight.brands = promise;
  return promise;
}

export async function loadFolders(): Promise<Board[]> {
  if (mcpCache.folders && mcpCache.folders.expiresAt > Date.now()) {
    return mcpCache.folders.value;
  }
  if (inFlight.folders) {
    return inFlight.folders;
  }

  const promise = (async () => {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      mcpCache.folders = { value: [], expiresAt: Date.now() + CACHE_TTL_MS };
      return [];
    }

    const { data, error } = await supabase
      .from("adtrack_folders")
      .select("id, name, description, accent_color, created_at")
      .order("created_at", { ascending: true });

    if (error || !data) {
      // Do not cache transient folder query errors
      return [];
    }

    const result = data as Board[];
    mcpCache.folders = { value: result, expiresAt: Date.now() + CACHE_TTL_MS };
    return result;
  })().finally(() => {
    if (inFlight.folders === promise) inFlight.folders = undefined;
  });

  inFlight.folders = promise;
  return promise;
}

export async function loadAllAds(): Promise<Ad[]> {
  if (mcpCache.ads && mcpCache.ads.expiresAt > Date.now()) {
    return mcpCache.ads.value;
  }
  if (inFlight.ads) {
    return inFlight.ads;
  }

  const promise = (async () => {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      mcpCache.ads = { value: SEED_ADS, expiresAt: Date.now() + CACHE_TTL_MS };
      return SEED_ADS;
    }

    const PAGE_SIZE = 1000;
    const MAX_PAGES = 12;
    const BATCH_CONCURRENCY = 3;

    const fetchPageWithRetry = async (page: number) => {
      const from = page * PAGE_SIZE;
      const to = (page + 1) * PAGE_SIZE - 1;
      let res = await supabase
        .from("adtrack_ads")
        .select("payload")
        .order("started_running_at", { ascending: false })
        .range(from, to);

      if (res.error) {
        await sleep(250);
        res = await supabase
          .from("adtrack_ads")
          .select("payload")
          .order("started_running_at", { ascending: false })
          .range(from, to);
      }
      return res;
    };

    const [countRes, page0Res] = await Promise.all([
      supabase.from("adtrack_ads").select("id", { count: "exact", head: true }),
      fetchPageWithRetry(0),
    ]);

    if (page0Res.error) {
      // Never cache fallback when Supabase errored
      return SEED_ADS;
    }

    const firstChunk = page0Res.data || [];
    const totalCount = countRes.count ?? firstChunk.length;
    const allRows: Ad[] = firstChunk.map((r) => r.payload as Ad);
    let hadError = Boolean(countRes.error);

    if (firstChunk.length >= PAGE_SIZE && totalCount > PAGE_SIZE) {
      const totalPages = Math.min(MAX_PAGES, Math.ceil(totalCount / PAGE_SIZE));
      const restPages = Array.from({ length: totalPages - 1 }, (_, i) => i + 1);

      for (let i = 0; i < restPages.length; i += BATCH_CONCURRENCY) {
        const batch = restPages.slice(i, i + BATCH_CONCURRENCY);
        const batchResults = await Promise.all(batch.map((p) => fetchPageWithRetry(p)));
        for (const res of batchResults) {
          if (res.error || !res.data) {
            hadError = true;
          } else {
            for (const row of res.data) {
              allRows.push(row.payload as Ad);
            }
          }
        }
      }
    }

    // Only cache when every page succeeded cleanly (never cache a partial snapshot)
    if (!hadError) {
      mcpCache.ads = { value: allRows, expiresAt: Date.now() + CACHE_TTL_MS };
    }
    return allRows;
  })().finally(() => {
    if (inFlight.ads === promise) inFlight.ads = undefined;
  });

  inFlight.ads = promise;
  return promise;
}

export async function loadAdsForBrand(brandId: string): Promise<Ad[]> {
  if (mcpCache.ads && mcpCache.ads.expiresAt > Date.now()) {
    return dedupeAds(mcpCache.ads.value.filter((a) => a.brand_id === brandId));
  }

  const cachedBrand = mcpCache.brandAds.get(brandId);
  if (cachedBrand && cachedBrand.expiresAt > Date.now()) {
    return cachedBrand.value;
  }

  const existingFlight = inFlight.brandAds.get(brandId);
  if (existingFlight) {
    return existingFlight;
  }

  const promise = (async () => {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      const seed = dedupeAds(SEED_ADS.filter((a) => a.brand_id === brandId));
      mcpCache.brandAds.set(brandId, {
        value: seed,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      return seed;
    }

    const PAGE_SIZE = 1000;
    const MAX_BRAND_PAGES = 10;
    const rows: Ad[] = [];
    let hadError = false;

    for (let page = 0; page < MAX_BRAND_PAGES; page++) {
      const from = page * PAGE_SIZE;
      const to = (page + 1) * PAGE_SIZE - 1;
      let res = await supabase
        .from("adtrack_ads")
        .select("payload")
        .eq("brand_id", brandId)
        .order("started_running_at", { ascending: false })
        .range(from, to);

      if (res.error) {
        await sleep(250);
        res = await supabase
          .from("adtrack_ads")
          .select("payload")
          .eq("brand_id", brandId)
          .order("started_running_at", { ascending: false })
          .range(from, to);
      }

      if (res.error || !res.data) {
        hadError = true;
        break;
      }

      for (const r of res.data) {
        rows.push(r.payload as Ad);
      }

      if (res.data.length < PAGE_SIZE) {
        break;
      }
    }

    const deduped = dedupeAds(rows);
    if (!hadError) {
      mcpCache.brandAds.set(brandId, {
        value: deduped,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
    }
    return deduped;
  })().finally(() => {
    if (inFlight.brandAds.get(brandId) === promise) {
      inFlight.brandAds.delete(brandId);
    }
  });

  inFlight.brandAds.set(brandId, promise);
  return promise;
}

export async function loadAdByIdOrExternalId(idOrExternal: string): Promise<Ad | null> {
  const needle = idOrExternal.trim();
  if (!needle) return null;

  if (mcpCache.ads && mcpCache.ads.expiresAt > Date.now()) {
    const hit = mcpCache.ads.value.find(
      (a) => a.id === needle || a.external_ad_id === needle
    );
    if (hit) return hit;
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return SEED_ADS.find((a) => a.id === needle || a.external_ad_id === needle) || null;
  }

  const { data: exactRow } = await supabase
    .from("adtrack_ads")
    .select("payload")
    .eq("id", needle)
    .maybeSingle();

  if (exactRow?.payload) return exactRow.payload as Ad;

  const { data: extRows } = await supabase
    .from("adtrack_ads")
    .select("payload")
    .filter("payload->>external_ad_id", "eq", needle)
    .limit(1);

  if (extRows?.[0]?.payload) return extRows[0].payload as Ad;
  return null;
}

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeDomainForMatch(urlOrName: string): string {
  return stripDiacritics(urlOrName)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0];
}

export function normalizeBrandKey(value: string): string {
  return stripDiacritics(value)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeDomainStem(urlOrName: string): string {
  const host = normalizeDomainForMatch(urlOrName);
  const withoutTld =
    !host.includes(" ") && host.includes(".")
      ? host.replace(
          /\.(com|dk|co\.uk|uk|de|se|no|fr|nl|eu|io|co|shop|store|paris|org|net|ai|us)$/i,
          ""
        )
      : host;
  return normalizeBrandKey(withoutTld);
}

function tokenizeBrandQuery(value: string): string[] {
  return stripDiacritics(value)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^@/, "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

export async function resolveBrand(query: string): Promise<Brand | null> {
  const q = query.trim();
  if (!q) return null;
  const brands = await loadAllBrands();
  const qLower = stripDiacritics(q).toLowerCase();
  const qDomain = normalizeDomainForMatch(q);
  const qCompact = normalizeBrandKey(q);
  const qStem = normalizeDomainStem(q);
  const qTokens = tokenizeBrandQuery(q);

  // 1. Exact ID, name, domain, or handle match
  const exact = brands.find((b) => {
    const bNameLower = stripDiacritics(b.name).toLowerCase();
    const bDomain = normalizeDomainForMatch(b.website_url || "");
    const bHandle = stripDiacritics(b.handle || "").toLowerCase().replace(/^@/, "");
    return (
      b.id.toLowerCase() === qLower ||
      bNameLower === qLower ||
      (bDomain.length > 0 && bDomain === qDomain) ||
      (bHandle.length > 0 && bHandle === qLower.replace(/^@/, ""))
    );
  });
  if (exact) return exact;

  // 2. Exact punctuation/space/TLD-stem normalized match
  if (qCompact.length >= 2) {
    const exactCompact = brands.find((b) => {
      const bIdKey = normalizeBrandKey(b.id);
      const bNameKey = normalizeBrandKey(b.name);
      const bDomainKey = normalizeBrandKey(normalizeDomainForMatch(b.website_url || ""));
      const bDomainStem = normalizeDomainStem(b.website_url || "");
      const bHandleKey = normalizeBrandKey(b.handle || "");
      return (
        bIdKey === qCompact ||
        bNameKey === qCompact ||
        bNameKey === qStem ||
        (bDomainKey.length > 0 && (bDomainKey === qCompact || bDomainKey === qStem)) ||
        (bDomainStem.length > 0 && (bDomainStem === qStem || bDomainStem === qCompact)) ||
        (bHandleKey.length > 0 && (bHandleKey === qCompact || bHandleKey === qStem))
      );
    });
    if (exactCompact) return exactCompact;
  }

  // 3. Prefix / substring match across normalized name, domain, ID, and handle
  if (qCompact.length >= 2) {
    const candidates = brands
      .map((b) => {
        const bIdKey = normalizeBrandKey(b.id);
        const bNameKey = normalizeBrandKey(b.name);
        const bDomainStem = normalizeDomainStem(b.website_url || "");
        const bHandleKey = normalizeBrandKey(b.handle || "");
        const keys = [bNameKey, bDomainStem, bIdKey, bHandleKey].filter(Boolean);

        const bNameTokens = tokenizeBrandQuery(b.name);
        let score = 0;
        if (keys.some((k) => k.startsWith(qCompact) || (qStem.length >= 2 && k.startsWith(qStem)))) {
          score = 3;
        } else if (
          keys.some((k) => k.includes(qCompact) || (qStem.length >= 2 && k.includes(qStem)))
        ) {
          score = 2;
        } else if (
          bNameTokens.length >= 1 &&
          qTokens.length >= bNameTokens.length &&
          bNameTokens.every((bt) => bt.length >= 3 && qTokens.includes(bt))
        ) {
          score = 1;
        } else if (
          bDomainStem.length >= 4 &&
          (qCompact.startsWith(bDomainStem) || qStem.startsWith(bDomainStem))
        ) {
          score = 1;
        }

        return { brand: b, score };
      })
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.brand.active_ads_count || 0) - (a.brand.active_ads_count || 0)
      );

    if (candidates.length > 0) return candidates[0].brand;
  }

  // 4. All-tokens match across combined brand fields (handles e.g. "bloon paris" matching name + domain)
  if (qTokens.length >= 2) {
    const tokenMatches = brands
      .filter((b) => {
        const hayTokens = tokenizeBrandQuery(
          [b.name, b.website_url, b.id, b.handle].filter(Boolean).join(" ")
        );
        return qTokens.every((qt) =>
          hayTokens.some((ht) => ht === qt || ht.startsWith(qt) || ht.includes(qt))
        );
      })
      .sort((a, b) => (b.active_ads_count || 0) - (a.active_ads_count || 0));

    if (tokenMatches.length > 0) return tokenMatches[0];
  }

  return null;
}

export async function resolveFolder(
  folderId?: string,
  folderName?: string
): Promise<Board | null> {
  const folders = await loadFolders();
  if (folderId) {
    const byId = folders.find((f) => f.id === folderId.trim());
    if (byId) return byId;
  }
  if (folderName) {
    const target = folderName.trim().toLowerCase();
    const exact = folders.find((f) => f.name.toLowerCase() === target);
    if (exact) return exact;
    const partial = folders.find((f) => f.name.toLowerCase().includes(target));
    if (partial) return partial;
  }
  return null;
}

export interface SearchAdsFilters {
  query?: string;
  brand?: string;
  market?: "ALL" | MarketCode;
  media_type?: "all" | "video" | "image" | "carousel";
  platform?: string;
  country?: string;
  gender?: "all" | "Women" | "Men" | "All";
  age_bucket?: "all" | "18-24" | "25-34" | "35-44" | "45-54" | "55+";
  min_reach?: number;
  min_active_days?: number;
  scaled_only?: boolean;
  has_transcript?: boolean;
  dedicated_lp_only?: boolean;
  folder_id?: string;
  sort_by?: "top" | "reach" | "longest" | "duplicated" | "newest";
  limit?: number;
  offset?: number;
  baseOrigin?: string;
}

export async function searchAndRankAds(filters: SearchAdsFilters) {
  const brands = await loadAllBrands();

  let targetBrand: Brand | null = null;
  if (filters.brand && filters.brand !== "all") {
    targetBrand = await resolveBrand(filters.brand);
  }

  let deduped: Ad[];
  let rankIndex: Map<string, AdRankingMeta>;

  if (targetBrand && !filters.folder_id) {
    // Fast brand-scoped query: avoids scanning all ~5k+ ads across all brands on cold start
    deduped = await loadAdsForBrand(targetBrand.id);
    rankIndex = buildAdRankIndex(deduped, [targetBrand]);
  } else {
    const rawAds = await loadAllAds();
    deduped = dedupeAds(rawAds);
    rankIndex = buildAdRankIndex(deduped, brands);
  }

  let pool = deduped.filter((ad) => {
    if (!filters.folder_id && isCustomMediaAd(ad)) return false;
    return true;
  });

  if (targetBrand) {
    pool = pool.filter((a) => a.brand_id === targetBrand!.id);
  } else if (filters.brand && filters.brand !== "all") {
    const bLower = stripDiacritics(filters.brand.trim()).toLowerCase();
    const bKey = normalizeBrandKey(filters.brand);
    pool = pool.filter((a) => {
      const idLower = a.brand_id.toLowerCase();
      const nameLower = stripDiacritics(a.brand_name || "").toLowerCase();
      const nameKey = normalizeBrandKey(a.brand_name || "");
      const idKey = normalizeBrandKey(a.brand_id || "");
      return (
        idLower === bLower ||
        nameLower.includes(bLower) ||
        (bKey.length >= 2 && (nameKey.includes(bKey) || idKey.includes(bKey)))
      );
    });
  }

  if (filters.market && filters.market !== "ALL") {
    if (filters.market === "DK") {
      pool = pool.filter((a) => a.market === "DK");
    } else if (filters.market === "US") {
      pool = pool.filter((a) => a.market !== "DK");
    } else {
      pool = pool.filter((a) => a.market === filters.market);
    }
  }

  if (filters.media_type && filters.media_type !== "all") {
    if (filters.media_type === "carousel") {
      pool = pool.filter(
        (a) =>
          a.media_type === "carousel" ||
          (Array.isArray(a.carousel_cards) && a.carousel_cards.length > 1)
      );
    } else {
      pool = pool.filter((a) => a.media_type === filters.media_type);
    }
  }

  if (filters.platform && filters.platform !== "all") {
    const pLower = filters.platform.toLowerCase();
    pool = pool.filter((a) =>
      (a.platforms || []).some((p) => p.toLowerCase().includes(pLower))
    );
  }

  if (filters.country && filters.country !== "all") {
    const cCode = filters.country.trim().toUpperCase();
    pool = pool.filter((a) => {
      const summary = summarizeAdAudience(a);
      return (
        summary.countries.some((c) => c.code === cCode) ||
        (a.targeted_countries || []).some((c) => c.toUpperCase() === cCode)
      );
    });
  }

  if (filters.gender && filters.gender !== "all") {
    pool = pool.filter((a) => {
      const summary = summarizeAdAudience(a);
      return summary.hasData && summary.dominantGender === filters.gender;
    });
  }

  if (filters.age_bucket && filters.age_bucket !== "all") {
    pool = pool.filter((a) => adMatchesAgeBucket(a, filters.age_bucket!));
  }

  if (typeof filters.min_reach === "number" && filters.min_reach > 0) {
    pool = pool.filter((a) => (a.eu_reach || 0) >= filters.min_reach!);
  }

  if (typeof filters.min_active_days === "number" && filters.min_active_days > 0) {
    pool = pool.filter(
      (a) => getActiveDays(a.started_running_at) >= filters.min_active_days!
    );
  }

  if (filters.scaled_only) {
    pool = pool.filter((a) => (a.duplicated_count || 1) >= 3);
  }

  if (filters.has_transcript) {
    pool = pool.filter((a) =>
      Boolean(a.ai_transcript && a.ai_transcript.trim().length > 0)
    );
  }

  if (filters.dedicated_lp_only) {
    pool = pool.filter((a) =>
      isDedicatedLandingPage(a.landing_page_path, a.landing_page_url)
    );
  }

  if (filters.folder_id) {
    pool = pool.filter((a) => (a.board_ids || []).includes(filters.folder_id!));
  }

  if (filters.query && filters.query.trim()) {
    const q = filters.query.trim().toLowerCase();
    pool = pool.filter((a) => {
      const hay = [
        a.brand_name,
        a.headline,
        a.primary_text,
        a.extracted_hook,
        a.ai_hook_verbal,
        a.ai_transcript,
        a.landing_page_url,
        a.user_notes,
      ]
        .filter(Boolean)
        .join("\n")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  const sortBy = filters.sort_by || "top";
  let sorted: Ad[];
  if (sortBy === "reach") {
    sorted = [...pool].sort(
      (a, b) =>
        (rankIndex.get(b.id)?.impressions || 0) -
        (rankIndex.get(a.id)?.impressions || 0)
    );
  } else if (sortBy === "longest") {
    sorted = [...pool].sort(
      (a, b) =>
        getActiveDays(b.started_running_at) - getActiveDays(a.started_running_at)
    );
  } else if (sortBy === "duplicated") {
    sorted = [...pool].sort(
      (a, b) => (b.duplicated_count || 1) - (a.duplicated_count || 1)
    );
  } else if (sortBy === "newest") {
    sorted = [...pool].sort(
      (a, b) =>
        new Date(b.started_running_at).getTime() -
        new Date(a.started_running_at).getTime()
    );
  } else {
    sorted = sortAdsForExplore(pool, rankIndex, Boolean(targetBrand));
  }

  const offset = Math.max(0, filters.offset || 0);
  const limit = Math.min(50, Math.max(1, filters.limit || 15));
  const slice = sorted.slice(offset, offset + limit);
  const baseOrigin = filters.baseOrigin || "https://app.tryflake.com";

  return {
    totalMatched: sorted.length,
    offset,
    limit,
    resolvedBrand: targetBrand ? { id: targetBrand.id, name: targetBrand.name } : null,
    items: slice.map((ad) => serializeAdSummary(ad, rankIndex.get(ad.id), baseOrigin)),
    rankIndex,
    brands,
  };
}

export function serializeBrandSummary(
  brand: Brand,
  baseOrigin = "https://app.tryflake.com"
) {
  const rev = estimateShopRevenueSummary(brand);
  return {
    id: brand.id,
    name: brand.name,
    website_url: brand.website_url,
    market: brand.market,
    category: brand.category,
    is_shopify: brand.is_shopify,
    logo_url: toMcpSafeImageUrl(brand.logo_url, baseOrigin) || null,
    storefront_image_url:
      toMcpSafeImageUrl(brand.storefront_image_url, baseOrigin) || null,
    avatar_initials: brand.avatar_initials || brand.name.slice(0, 2).toUpperCase(),
    avatar_color: brand.avatar_color || "#0027eb",
    active_ads_count: brand.active_ads_count ?? 0,
    monthly_visits: brand.monthly_visits ?? 0,
    traffic_source: brand.traffic_source || null,
    traffic_growth_pct: brand.traffic_growth_pct ?? null,
    tranco_rank: brand.tranco_rank ?? null,
    est_monthly_revenue_dkk: rev.monthlyRevenueDkk,
    formatted_monthly_revenue: rev.formattedRevenue,
    estimated_aov_dkk: rev.formattedAov,
    trustpilot_score: brand.trustpilot_score ?? null,
    trustpilot_reviews: brand.trustpilot_reviews ?? null,
    pixels_count: brand.pixels?.length ?? 0,
    shopify_apps_count: brand.shopify_apps?.length ?? 0,
    pixels: (brand.pixels || []).slice(0, 5),
    shopify_apps: (brand.shopify_apps || []).slice(0, 5),
    discovered_funnels_count: brand.discovered_landing_pages?.length ?? 0,
    meta_ad_library_url: brand.meta_ad_library_url || null,
  };
}

export function serializeBrandDetail(
  brand: Brand,
  brandAds: Ad[],
  baseOrigin = "https://app.tryflake.com"
) {
  const rev = estimateShopRevenueSummary(brand, brandAds);
  const audience = summarizeAdsAudience(brandAds);
  const offers = analyzeShopOfferStrategy(brand, brandAds);
  const rankIndex = buildAdRankIndex(brandAds, [brand]);
  const topAds = sortAdsForExplore(brandAds, rankIndex, true)
    .slice(0, 6)
    .map((ad) => serializeAdSummary(ad, rankIndex.get(ad.id), baseOrigin));

  const mediaMix = {
    total_unique_ads: brandAds.length,
    video: brandAds.filter((a) => a.media_type === "video").length,
    image: brandAds.filter((a) => a.media_type === "image").length,
    carousel: brandAds.filter((a) => a.media_type === "carousel").length,
    transcribed_videos: brandAds.filter((a) => Boolean(a.ai_transcript?.trim())).length,
  };

  return {
    id: brand.id,
    name: brand.name,
    handle: brand.handle,
    logo_url: toMcpSafeImageUrl(brand.logo_url, baseOrigin) || null,
    storefront_image_url:
      toMcpSafeImageUrl(brand.storefront_image_url, baseOrigin) || null,
    avatar_initials: brand.avatar_initials || brand.name.slice(0, 2).toUpperCase(),
    avatar_color: brand.avatar_color || "#0027eb",
    website_url: brand.website_url,
    market: brand.market,
    language: brand.language,
    category: brand.category,
    description: brand.description,
    is_shopify: brand.is_shopify,
    shopify_theme: brand.shopify_theme,
    meta_page_id: brand.meta_page_id,
    meta_ad_library_url: brand.meta_ad_library_url,
    active_ads_count: brand.active_ads_count ?? brandAds.length,
    monthly_visits: brand.monthly_visits ?? 0,
    traffic_source: brand.traffic_source,
    traffic_growth_pct: brand.traffic_growth_pct,
    tranco_rank: brand.tranco_rank,
    revenue_estimate: {
      monthly_revenue_dkk: rev.monthlyRevenueDkk,
      formatted_revenue: rev.formattedRevenue,
      formatted_aov: rev.formattedAov,
      cvr_pct: rev.cvrPct,
      has_bundles: rev.hasBundles,
      aov_source: rev.aovSource,
      aov_note: rev.aovNote,
    },
    trustpilot: brand.trustpilot_score
      ? { score: brand.trustpilot_score, reviews: brand.trustpilot_reviews ?? null }
      : null,
    pixels: brand.pixels || [],
    shopify_apps: brand.shopify_apps || [],
    top_products: (brand.top_products || []).slice(0, 8).map((p) => ({
      ...p,
      image_url: toMcpSafeImageUrl(p.image_url, baseOrigin) || p.image_url,
    })),
    latest_products: (brand.latest_products || []).slice(0, 6).map((p) => ({
      ...p,
      image_url: toMcpSafeImageUrl(p.image_url, baseOrigin) || p.image_url,
    })),
    discovered_landing_pages: (brand.discovered_landing_pages || []).slice(0, 15),
    media_mix: mediaMix,
    audience_summary: audience.hasData
      ? {
          headline: audience.headline,
          total_eu_reach: audience.totalReach,
          dominant_gender: audience.dominantGender,
          female_pct: audience.femalePct,
          male_pct: audience.malePct,
          core_age_span: audience.coreAgeSpan,
          top_countries: audience.countries.slice(0, 6),
        }
      : null,
    offer_strategy: {
      primary_stack: offers.primaryStack,
      levers: offers.levers.map((l) => ({
        id: l.id,
        label: l.label,
        detail: l.detail,
        ad_count: l.adCount,
        ad_pct: l.adPct,
        store_signal: l.storeSignal,
      })),
      tested_claims: offers.testedClaims.slice(0, 8).map((c) => ({
        tag: c.tag,
        text: c.text,
        ad_id: c.ad.id,
      })),
    },
    top_5_ads: topAds,
    last_synced_at: brand.last_synced_at,
  };
}

export function serializeAdSummary(
  ad: Ad,
  rank?: AdRankingMeta,
  baseOrigin = "https://app.tryflake.com"
) {
  const activeDays = getActiveDays(ad.started_running_at);
  const spend = getAdSpendDkk(ad, activeDays);
  const hook = (ad.ai_hook_verbal || ad.extracted_hook || "").trim();
  const safeThumb =
    toMcpSafeImageUrl(ad.thumbnail_url || ad.fallback_image_url, baseOrigin) || "";
  const safeMediaUrl =
    ad.media_type === "video"
      ? ad.media_url
      : toMcpSafeImageUrl(ad.media_url, baseOrigin) || safeThumb;

  return {
    id: ad.id,
    external_ad_id: ad.external_ad_id || null,
    brand_id: ad.brand_id,
    brand_name: ad.brand_name,
    brand_handle: ad.brand_handle,
    brand_logo_url: toMcpSafeImageUrl(ad.brand_logo_url, baseOrigin) || null,
    brand_avatar_initials:
      ad.brand_avatar_initials || ad.brand_name.slice(0, 2).toUpperCase(),
    brand_avatar_color: ad.brand_avatar_color || "#0027eb",
    market: ad.market,
    source_url: ad.source_url,
    media_type: ad.media_type,
    display_format: ad.display_format || null,
    aspect_ratio: ad.aspect_ratio,
    duration_seconds: ad.duration_seconds ?? null,
    active_days: activeDays,
    started_running_at: ad.started_running_at,
    duplicated_count: ad.duplicated_count || 1,
    brand_rank: rank?.brandRank ?? null,
    winner_score: rank?.winnerScore ?? null,
    tier: rank?.tier ?? null,
    eu_reach: ad.eu_reach ?? null,
    impressions: rank?.impressions ?? null,
    est_spend_dkk: spend?.totalDkk ?? null,
    est_daily_spend_dkk: spend?.dailyDkk ?? null,
    headline: ad.headline || "",
    hook_0_3s: hook || null,
    primary_text_preview: (ad.primary_text || "").slice(0, 240),
    has_transcript: Boolean(ad.ai_transcript && ad.ai_transcript.trim().length > 0),
    cta_text: ad.cta_text || "",
    landing_page_url: ad.landing_page_url || "",
    has_dedicated_lp: isDedicatedLandingPage(ad.landing_page_path, ad.landing_page_url),
    platforms: ad.platforms || [],
    media_url: safeMediaUrl,
    thumbnail_url: safeThumb,
    carousel_cards_count: Array.isArray(ad.carousel_cards) ? ad.carousel_cards.length : 0,
    board_ids: ad.board_ids || [],
    user_notes: ad.user_notes || "",
    is_favorite: Boolean(ad.is_favorite),
  };
}
