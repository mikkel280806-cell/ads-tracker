import { getSupabaseServerClient } from "@/lib/supabase";
import { sanitizeBrandProducts } from "@/lib/product-sanitizer";
import { SEED_ADS, SEED_BRANDS } from "@/lib/seed-data";
import { dedupeAds, getActiveDays, isDedicatedLandingPage } from "@/lib/url-parser";
import { classifyFunnelType } from "@/lib/ad-analyzer";
import { buildAdRankIndex, sortAdsForExplore, type AdRankingMeta } from "@/lib/ad-ranking";
import {
  adMatchesAgeBucket,
  analyzeShopOfferStrategy,
  estimateShopRevenueSummary,
  getAdSpendDkk,
  summarizeAdAudience,
  summarizeAdsAudience,
} from "@/lib/audience-insights";
import {
  flattenFoldersForPicker,
  getChildFolders,
  getDescendantFolderIds,
  getFolderPath,
  normalizeParentId,
} from "@/lib/folder-tree";
import { toMcpSafeBrandLogoUrl, toMcpSafeImageUrl } from "@/lib/mcp/media";
import { rewriteLegacyMediaHost } from "@/lib/media-host";
import { hybridAiSearchAds } from "@/lib/ai-enrichment";
import type { Ad, AdAiAnalysis, Board, Brand, MarketCode } from "@/lib/types";

export const CUSTOM_MEDIA_BRAND_ID = "custom-media";

export const DEFAULT_SEARCH_LIMIT = 8;
export const MAX_SEARCH_LIMIT = 15;
export const MAX_FOLDER_ADS_LIMIT = 20;
export const MAX_HOOKS_LIMIT = 20;
export const MAX_PRIMARY_TEXT_PREVIEW_CHARS = 140;

const CACHE_TTL_MS = 30_000;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export interface BrandVelocityData {
  brand_id: string;
  total_ads_in_db: number;
  velocity_30d: number;
  sparkline: number[];
}

export interface EnrichedFolderPreviewAd {
  id: string;
  brand_name: string;
  media_type: string;
  headline: string;
  thumbnail_url?: string;
}

export interface EnrichedFolderSummary extends Board {
  parent_id: string | null;
  path: string;
  depth: number;
  child_folders_count: number;
  saved_ads_count: number;
  total_ads_count: number;
  preview_ads: EnrichedFolderPreviewAd[];
}

export interface CatalogStatsResult {
  shops_total: number;
  shops_dk: number;
  shops_us_global: number;
  unique_ads_total: number;
  unique_ads_dk: number;
  unique_ads_us: number;
  unique_ads_us_global: number;
  folders_total: number;
  by_format: {
    video: number;
    image: number;
    carousel: number;
    with_transcript: number;
    with_dedicated_lp: number;
  };
  folders: EnrichedFolderSummary[];
}

export interface SpokenHookItem {
  ad_id: string;
  brand_id?: string;
  brand_name: string;
  brand_logo_url: string | null;
  hook: string;
  hook_category: string | null;
  started_running_at: string | null;
  started_label: string | null;
  active_days: number;
  duplicated_count: number;
  brand_rank: number | null;
  media_type: string;
}

export interface DedicatedLandingPageItem {
  url: string;
  path: string;
  funnel_type: string;
  ads_count: number;
  total_variants: number;
  brands: string[];
  sample_ad_ids: string[];
}

export interface HooksAndFunnelsResult {
  total_ads_scanned: number;
  spoken_hooks: SpokenHookItem[];
  dedicated_landing_pages: DedicatedLandingPageItem[];
}

interface TtlEntry<T> {
  value: T;
  expiresAt: number;
}

interface RpcSearchAdRow {
  id: string;
  brand_id: string;
  brand_name: string;
  market: string;
  media_type: string;
  started_running_at: string;
  duplicated_count: number;
  eu_reach: number | string;
  has_transcript: boolean;
  has_dedicated_lp: boolean;
  hook_category: string | null;
  brand_rank: number;
  brand_total_ads: number;
  winner_score: number;
  tier: AdRankingMeta["tier"];
  est_impressions: number | string;
  est_daily_impressions: number | string;
  impressions_source: "meta_eu" | "estimated";
  payload: Ad;
  total_count: number | string;
}

interface RpcCatalogStatsRow {
  shops_total?: number;
  shops_dk?: number;
  shops_us_global?: number;
  unique_ads_total?: number;
  unique_ads_dk?: number;
  unique_ads_us?: number;
  unique_ads_us_global?: number;
  folders_total?: number;
  by_format?: {
    video?: number;
    image?: number;
    carousel?: number;
    with_transcript?: number;
    with_dedicated_lp?: number;
  };
  folders?: Array<{
    id: string;
    name: string;
    description: string;
    accent_color: string;
    parent_id?: string | null;
    created_at: string;
    child_folders_count?: number;
    saved_ads_count?: number;
    total_ads_count?: number;
    preview_ads?: EnrichedFolderPreviewAd[];
  }>;
}

interface RpcBrandVelocityRow {
  brand_id: string;
  total_ads_in_db: number;
  velocity_30d: number;
  sparkline: number[] | null;
}

interface RpcHooksAndFunnelsRow {
  total_ads_scanned?: number;
  spoken_hooks?: Array<{
    ad_id: string;
    brand_id?: string;
    brand_name: string;
    brand_logo_url?: string | null;
    hook: string;
    hook_category?: string | null;
    started_running_at?: string | null;
    active_days: number;
    duplicated_count: number;
    brand_rank?: number | null;
    media_type: string;
  }>;
  dedicated_landing_pages?: Array<{
    url: string;
    path: string;
    ads_count: number;
    total_variants: number;
    brands?: string[];
    sample_ad_ids?: string[];
  }>;
}

const mcpCache: {
  brands?: TtlEntry<Brand[]>;
  ads?: TtlEntry<Ad[]>;
  folders?: TtlEntry<Board[]>;
  brandVelocities?: TtlEntry<Map<string, BrandVelocityData>>;
  catalogStats: Map<string, TtlEntry<CatalogStatsResult>>;
  brandAds: Map<string, TtlEntry<Ad[]>>;
} = {
  catalogStats: new Map(),
  brandAds: new Map(),
};

const inFlight: {
  brands?: Promise<Brand[]>;
  ads?: Promise<Ad[]>;
  folders?: Promise<Board[]>;
  brandVelocities?: Promise<Map<string, BrandVelocityData>>;
  catalogStats: Map<string, Promise<CatalogStatsResult>>;
  brandAds: Map<string, Promise<Ad[]>>;
} = {
  catalogStats: new Map(),
  brandAds: new Map(),
};

export function invalidateMcpCache() {
  mcpCache.brands = undefined;
  mcpCache.ads = undefined;
  mcpCache.folders = undefined;
  mcpCache.brandVelocities = undefined;
  mcpCache.catalogStats.clear();
  mcpCache.brandAds.clear();
  inFlight.brands = undefined;
  inFlight.ads = undefined;
  inFlight.folders = undefined;
  inFlight.brandVelocities = undefined;
  inFlight.catalogStats.clear();
  inFlight.brandAds.clear();
}

export function getCachedAllAds(): Ad[] | null {
  if (mcpCache.ads && mcpCache.ads.expiresAt > Date.now()) {
    return mcpCache.ads.value;
  }
  return null;
}

export function formatShortStartedLabel(startedAt?: string | null): string | null {
  if (!startedAt) return null;
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return null;
  const month = SHORT_MONTHS[date.getUTCMonth()];
  const day = date.getUTCDate();
  return `${month} ${day}`;
}

function compactPreview(text?: string | null, maxLen = MAX_PRIMARY_TEXT_PREVIEW_CHARS): string {
  if (!text) return "";
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1).trimEnd()}…`;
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
    parent_id: normalizeParentId(board.parent_id),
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

function normalizeFolderSummaries(
  rows: RpcCatalogStatsRow["folders"],
  baseOrigin: string
): EnrichedFolderSummary[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const rawById = new Map<
    string,
    {
      board: Board;
      child_folders_count?: number;
      saved_ads_count: number;
      total_ads_count?: number;
      preview_ads: EnrichedFolderPreviewAd[];
    }
  >();

  const rawBoards: Board[] = rows.map((f) => {
    const parentId = normalizeParentId(f.parent_id);
    const board: Board = {
      id: f.id,
      name: f.name,
      description: f.description || "",
      accent_color: f.accent_color || "#0027eb",
      parent_id: parentId,
      created_at: f.created_at,
    };
    const savedCount = Number(f.saved_ads_count) || 0;
    const totalCount =
      f.total_ads_count !== undefined && f.total_ads_count !== null
        ? Number(f.total_ads_count) || 0
        : savedCount;

    rawById.set(f.id, {
      board,
      child_folders_count:
        f.child_folders_count !== undefined && f.child_folders_count !== null
          ? Number(f.child_folders_count) || 0
          : undefined,
      saved_ads_count: savedCount,
      total_ads_count: totalCount,
      preview_ads: (Array.isArray(f.preview_ads) ? f.preview_ads : [])
        .slice(0, 3)
        .map((p) => ({
          id: p.id,
          brand_name: p.brand_name,
          media_type: p.media_type,
          headline: p.headline || "",
          thumbnail_url: toMcpSafeImageUrl(p.thumbnail_url, baseOrigin),
        })),
    });
    return board;
  });

  const flattened = flattenFoldersForPicker(rawBoards);
  return flattened.map(({ board, depth, pathLabel }) => {
    const meta = rawById.get(board.id)!;
    const childCount =
      meta.child_folders_count !== undefined
        ? meta.child_folders_count
        : getChildFolders(rawBoards, board.id).length;
    return {
      ...board,
      parent_id: normalizeParentId(board.parent_id),
      path: pathLabel,
      depth,
      child_folders_count: childCount,
      saved_ads_count: meta.saved_ads_count,
      total_ads_count: meta.total_ads_count ?? meta.saved_ads_count,
      preview_ads: meta.preview_ads,
    };
  });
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
      return SEED_BRANDS.filter(
        (b) => b.id !== CUSTOM_MEDIA_BRAND_ID && b.is_tracked !== false
      );
    }

    const result = res.data
      .map((r) => sanitizeBrandProducts(r.payload as Brand))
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
      .select("id, name, description, accent_color, parent_id, created_at")
      .order("created_at", { ascending: true });

    if (error || !data) {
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

/**
 * Fast (~1ms) folder summary loader powered by `mcp_folder_summaries()` + GIN index on `board_ids`.
 * Eliminates scanning all ads just to count saved items & fetch 3 preview thumbnails.
 */
export async function loadEnrichedFolders(
  baseOrigin = "https://app.tryflake.com"
): Promise<EnrichedFolderSummary[]> {
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase.rpc("mcp_folder_summaries");
  if (!error && Array.isArray(data)) {
    return normalizeFolderSummaries(data as RpcCatalogStatsRow["folders"], baseOrigin);
  }

  // Fallback without full-table ad scan: return folder metadata with tree hierarchy
  const folders = await loadFolders();
  return normalizeFolderSummaries(
    folders.map((f) => ({
      id: f.id,
      name: f.name,
      description: f.description,
      accent_color: f.accent_color,
      parent_id: normalizeParentId(f.parent_id),
      created_at: f.created_at,
      saved_ads_count: 0,
      total_ads_count: 0,
      preview_ads: [],
    })),
    baseOrigin
  );
}

function buildSeedBrandVelocities(): Map<string, BrandVelocityData> {
  const map = new Map<string, BrandVelocityData>();
  const cleanAds = SEED_ADS.filter((a) => !isCustomMediaAd(a));
  const maxMs = cleanAds.reduce((max, ad) => {
    const ms = new Date(ad.started_running_at).getTime();
    return Number.isNaN(ms) ? max : Math.max(max, ms);
  }, Date.now());
  const cutoff30 = maxMs - 30 * 86_400_000;
  const cutoff84 = maxMs - 84 * 86_400_000;

  for (const ad of cleanAds) {
    const entry = map.get(ad.brand_id) || {
      brand_id: ad.brand_id,
      total_ads_in_db: 0,
      velocity_30d: 0,
      sparkline: Array(12).fill(0) as number[],
    };
    entry.total_ads_in_db += 1;
    const ms = new Date(ad.started_running_at).getTime();
    if (!Number.isNaN(ms)) {
      if (ms >= cutoff30) entry.velocity_30d += 1;
      if (ms > cutoff84 && ms <= maxMs + 86_400_000) {
        const weeksAgo = Math.floor((maxMs - ms) / (7 * 86_400_000));
        const idx = 11 - Math.min(11, Math.max(0, weeksAgo));
        entry.sparkline[idx] += 1;
      }
    }
    map.set(ad.brand_id, entry);
  }
  return map;
}

/**
 * Fast (~14ms) per-brand 30d creative velocity & 12-week sparkline map via `mcp_brand_velocity()`.
 */
export async function loadBrandVelocities(): Promise<Map<string, BrandVelocityData>> {
  if (mcpCache.brandVelocities && mcpCache.brandVelocities.expiresAt > Date.now()) {
    return mcpCache.brandVelocities.value;
  }
  if (inFlight.brandVelocities) {
    return inFlight.brandVelocities;
  }

  const promise = (async () => {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      const seed = buildSeedBrandVelocities();
      mcpCache.brandVelocities = { value: seed, expiresAt: Date.now() + CACHE_TTL_MS };
      return seed;
    }

    let res = await supabase.rpc("mcp_brand_velocity");
    if (res.error) {
      await sleep(150);
      res = await supabase.rpc("mcp_brand_velocity");
    }

    if (res.error || !Array.isArray(res.data)) {
      return new Map<string, BrandVelocityData>();
    }

    const map = new Map<string, BrandVelocityData>();
    for (const row of res.data as RpcBrandVelocityRow[]) {
      if (!row?.brand_id) continue;
      map.set(row.brand_id, {
        brand_id: row.brand_id,
        total_ads_in_db: Number(row.total_ads_in_db) || 0,
        velocity_30d: Number(row.velocity_30d) || 0,
        sparkline: Array.isArray(row.sparkline)
          ? row.sparkline.map((v) => Number(v) || 0)
          : [],
      });
    }

    mcpCache.brandVelocities = { value: map, expiresAt: Date.now() + CACHE_TTL_MS };
    return map;
  })().finally(() => {
    if (inFlight.brandVelocities === promise) inFlight.brandVelocities = undefined;
  });

  inFlight.brandVelocities = promise;
  return promise;
}

function buildSeedCatalogStats(
  market: "ALL" | "DK" | "US"
): CatalogStatsResult {
  const brands = SEED_BRANDS.filter(
    (b) => b.id !== CUSTOM_MEDIA_BRAND_ID && b.is_tracked !== false
  );
  const allAds = dedupeAds(SEED_ADS).filter((a) => !isCustomMediaAd(a));
  const scopedAds =
    market === "DK"
      ? allAds.filter((a) => a.market === "DK")
      : market === "US"
        ? allAds.filter((a) => a.market !== "DK")
        : allAds;

  const dkAds = allAds.filter((a) => a.market === "DK");
  const usAds = allAds.filter((a) => a.market !== "DK");
  const dkBrands = brands.filter((b) => b.market === "DK");
  const usBrands = brands.filter((b) => b.market !== "DK");

  return {
    shops_total: brands.length,
    shops_dk: dkBrands.length,
    shops_us_global: usBrands.length,
    unique_ads_total: allAds.length,
    unique_ads_dk: dkAds.length,
    unique_ads_us: usAds.length,
    unique_ads_us_global: usAds.length,
    folders_total: 0,
    by_format: {
      video: scopedAds.filter((a) => a.media_type === "video").length,
      image: scopedAds.filter((a) => a.media_type === "image").length,
      carousel: scopedAds.filter(
        (a) =>
          a.media_type === "carousel" ||
          (Array.isArray(a.carousel_cards) && a.carousel_cards.length > 1)
      ).length,
      with_transcript: scopedAds.filter((a) => Boolean(a.ai_transcript?.trim())).length,
      with_dedicated_lp: scopedAds.filter((a) =>
        isDedicatedLandingPage(a.landing_page_path, a.landing_page_url)
      ).length,
    },
    folders: [],
  };
}

/**
 * Fast (~6ms) catalog totals, format breakdown & folder summaries via `mcp_catalog_stats()`.
 * Uses Postgres Index-Only Scans with ZERO full-table JSONB payload transfers.
 */
export async function loadCatalogStats(
  market: "ALL" | "DK" | "US" = "ALL",
  baseOrigin = "https://app.tryflake.com"
): Promise<CatalogStatsResult> {
  const key = `${market}|${baseOrigin}`;
  const cached = mcpCache.catalogStats.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const existingFlight = inFlight.catalogStats.get(key);
  if (existingFlight) {
    return existingFlight;
  }

  const promise = (async () => {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      const seed = buildSeedCatalogStats(market);
      mcpCache.catalogStats.set(key, { value: seed, expiresAt: Date.now() + CACHE_TTL_MS });
      return seed;
    }

    let res = await supabase.rpc("mcp_catalog_stats", { p_market: market });
    if (res.error) {
      await sleep(150);
      res = await supabase.rpc("mcp_catalog_stats", { p_market: market });
    }

    if (res.error || !res.data || typeof res.data !== "object") {
      return buildSeedCatalogStats(market);
    }

    const raw = res.data as RpcCatalogStatsRow;
    const folders = normalizeFolderSummaries(raw.folders, baseOrigin);
    const uniqueUs = Number(raw.unique_ads_us ?? raw.unique_ads_us_global) || 0;

    const result: CatalogStatsResult = {
      shops_total: Number(raw.shops_total) || 0,
      shops_dk: Number(raw.shops_dk) || 0,
      shops_us_global: Number(raw.shops_us_global) || 0,
      unique_ads_total: Number(raw.unique_ads_total) || 0,
      unique_ads_dk: Number(raw.unique_ads_dk) || 0,
      unique_ads_us: uniqueUs,
      unique_ads_us_global: uniqueUs,
      folders_total: Number(raw.folders_total ?? folders.length) || 0,
      by_format: {
        video: Number(raw.by_format?.video) || 0,
        image: Number(raw.by_format?.image) || 0,
        carousel: Number(raw.by_format?.carousel) || 0,
        with_transcript: Number(raw.by_format?.with_transcript) || 0,
        with_dedicated_lp: Number(raw.by_format?.with_dedicated_lp) || 0,
      },
      folders,
    };

    mcpCache.catalogStats.set(key, { value: result, expiresAt: Date.now() + CACHE_TTL_MS });
    return result;
  })().finally(() => {
    if (inFlight.catalogStats.get(key) === promise) {
      inFlight.catalogStats.delete(key);
    }
  });

  inFlight.catalogStats.set(key, promise);
  return promise;
}

/**
 * Fast SQL extraction of top spoken hooks & grouped dedicated landing pages
 * via `mcp_hooks_and_funnels()`, scoped by brand or market and capped in Postgres.
 */
export async function loadHooksAndFunnels(options: {
  brandId?: string | null;
  market?: "ALL" | "DK" | "US";
  limit?: number;
  baseOrigin?: string;
}): Promise<HooksAndFunnelsResult> {
  const baseOrigin = options.baseOrigin || "https://app.tryflake.com";
  const limit = Math.min(MAX_HOOKS_LIMIT, Math.max(1, options.limit || DEFAULT_SEARCH_LIMIT));
  const market = options.market || "ALL";
  const brandId = options.brandId?.trim() || null;

  const supabase = getSupabaseServerClient();
  if (supabase) {
    let res = await supabase.rpc("mcp_hooks_and_funnels", {
      p_brand_id: brandId,
      p_market: market,
      p_limit: limit,
    });
    if (res.error) {
      await sleep(150);
      res = await supabase.rpc("mcp_hooks_and_funnels", {
        p_brand_id: brandId,
        p_market: market,
        p_limit: limit,
      });
    }

    if (!res.error && res.data && typeof res.data === "object") {
      const raw = res.data as RpcHooksAndFunnelsRow;
      const brands = await loadAllBrands();
      const brandById = new Map(brands.map((b) => [b.id, b]));
      const spokenHooks: SpokenHookItem[] = (raw.spoken_hooks || []).map((h) => {
        const b = h.brand_id ? brandById.get(h.brand_id) : undefined;
        return {
          ad_id: h.ad_id,
          brand_id: h.brand_id,
          brand_name: h.brand_name,
          brand_logo_url:
            toMcpSafeBrandLogoUrl(
              h.brand_logo_url || b?.logo_url,
              b?.website_url,
              baseOrigin
            ) || null,
          hook: (h.hook || "").trim(),
          hook_category: h.hook_category || null,
          started_running_at: h.started_running_at || null,
          started_label: formatShortStartedLabel(h.started_running_at),
          active_days: Number(h.active_days) || getActiveDays(h.started_running_at || undefined),
          duplicated_count: Number(h.duplicated_count) || 1,
          brand_rank: h.brand_rank != null ? Number(h.brand_rank) : null,
          media_type: h.media_type,
        };
      });

      const dedicatedLandingPages: DedicatedLandingPageItem[] = (
        raw.dedicated_landing_pages || []
      ).map((lp) => {
        let lpPath = lp.path || "/";
        if (lpPath === "/" && lp.url) {
          try {
            lpPath = new URL(lp.url).pathname || "/";
          } catch {
            // keep fallback
          }
        }
        return {
          url: lp.url,
          path: lpPath,
          funnel_type: classifyFunnelType(lp.url, lpPath),
          ads_count: Number(lp.ads_count) || 0,
          total_variants: Number(lp.total_variants) || 0,
          brands: Array.isArray(lp.brands) ? lp.brands : [],
          sample_ad_ids: Array.isArray(lp.sample_ad_ids) ? lp.sample_ad_ids : [],
        };
      });

      return {
        total_ads_scanned: Number(raw.total_ads_scanned) || 0,
        spoken_hooks: spokenHooks,
        dedicated_landing_pages: dedicatedLandingPages,
      };
    }
  }

  // Fallback when Supabase is unconfigured
  let ads = dedupeAds(SEED_ADS).filter((a) => !isCustomMediaAd(a));
  if (brandId) {
    ads = ads.filter((a) => a.brand_id === brandId);
  } else if (market === "DK") {
    ads = ads.filter((a) => a.market === "DK");
  } else if (market === "US") {
    ads = ads.filter((a) => a.market !== "DK");
  }

  const brands = await loadAllBrands();
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const rankIndex = buildAdRankIndex(ads, brands);

  const spoken_hooks: SpokenHookItem[] = ads
    .filter((a) => Boolean((a.ai_hook_verbal || a.extracted_hook || "").trim()))
    .sort(
      (a, b) =>
        (rankIndex.get(b.id)?.winnerScore || 0) - (rankIndex.get(a.id)?.winnerScore || 0)
    )
    .slice(0, limit)
    .map((a) => ({
      ad_id: a.id,
      brand_id: a.brand_id,
      brand_name: a.brand_name,
      brand_logo_url:
        toMcpSafeBrandLogoUrl(
          a.brand_logo_url || brandById.get(a.brand_id)?.logo_url,
          brandById.get(a.brand_id)?.website_url || a.landing_page_url,
          baseOrigin
        ) || null,
      hook: (a.ai_hook_verbal || a.extracted_hook || "").trim(),
      hook_category: a.hook_category || null,
      started_running_at: a.started_running_at || null,
      started_label: formatShortStartedLabel(a.started_running_at),
      active_days: getActiveDays(a.started_running_at),
      duplicated_count: a.duplicated_count || 1,
      brand_rank: rankIndex.get(a.id)?.brandRank ?? null,
      media_type: a.media_type,
    }));

  const lpGroups = new Map<
    string,
    {
      url: string;
      path: string;
      funnel_type: string;
      ads_count: number;
      total_variants: number;
      sample_ad_ids: string[];
      brands: Set<string>;
    }
  >();

  for (const ad of ads) {
    if (!ad.landing_page_url) continue;
    if (!isDedicatedLandingPage(ad.landing_page_path, ad.landing_page_url)) continue;
    const cleanUrl = ad.landing_page_url.split("?")[0];
    let lpPath = ad.landing_page_path || "/";
    try {
      lpPath = new URL(cleanUrl).pathname || "/";
    } catch {
      // keep fallback
    }
    const key = cleanUrl.toLowerCase();
    const cur = lpGroups.get(key) || {
      url: cleanUrl,
      path: lpPath,
      funnel_type: classifyFunnelType(cleanUrl, lpPath),
      ads_count: 0,
      total_variants: 0,
      sample_ad_ids: [],
      brands: new Set<string>(),
    };
    cur.ads_count += 1;
    cur.total_variants += ad.duplicated_count || 1;
    cur.brands.add(ad.brand_name);
    if (cur.sample_ad_ids.length < 3) cur.sample_ad_ids.push(ad.id);
    lpGroups.set(key, cur);
  }

  const dedicated_landing_pages: DedicatedLandingPageItem[] = Array.from(lpGroups.values())
    .sort((a, b) => b.total_variants - a.total_variants || b.ads_count - a.ads_count)
    .slice(0, limit)
    .map((g) => ({
      url: g.url,
      path: g.path,
      funnel_type: g.funnel_type,
      ads_count: g.ads_count,
      total_variants: g.total_variants,
      brands: Array.from(g.brands),
      sample_ad_ids: g.sample_ad_ids,
    }));

  return {
    total_ads_scanned: ads.length,
    spoken_hooks,
    dedicated_landing_pages,
  };
}

/**
 * Legacy full-table ad loader. Avoid calling during normal MCP operations —
 * use `searchAndRankAds`, `loadCatalogStats`, `loadEnrichedFolders`, `loadBrandVelocities`,
 * `loadHooksAndFunnels`, or `loadAdsForBrand` instead.
 */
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
    .select("payload, ai_analysis, ai_analyzed_at")
    .eq("id", needle)
    .maybeSingle();

  if (exactRow?.payload) {
    const ad = exactRow.payload as Ad;
    if (!ad.ai_analysis && exactRow.ai_analysis) {
      ad.ai_analysis = exactRow.ai_analysis as AdAiAnalysis;
      ad.ai_analyzed_at = ad.ai_analyzed_at || (exactRow.ai_analyzed_at as string | undefined);
    }
    return ad;
  }

  // Uses partial B-tree index idx_adtrack_ads_external_ad_id (~0.04ms)
  const { data: indexedExtRow, error: extColErr } = await supabase
    .from("adtrack_ads")
    .select("payload, ai_analysis, ai_analyzed_at")
    .eq("external_ad_id", needle)
    .limit(1)
    .maybeSingle();

  if (!extColErr) {
    if (!indexedExtRow?.payload) return null;
    const ad = indexedExtRow.payload as Ad;
    if (!ad.ai_analysis && indexedExtRow.ai_analysis) {
      ad.ai_analysis = indexedExtRow.ai_analysis as AdAiAnalysis;
      ad.ai_analyzed_at = ad.ai_analyzed_at || (indexedExtRow.ai_analyzed_at as string | undefined);
    }
    return ad;
  }

  // Fallback for older databases without the indexed external_ad_id column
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

function splitFolderPathSegments(raw: string): string[] {
  return raw
    .split(/\s*[/>›]\s*/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export async function resolveFolder(
  folderId?: string,
  folderName?: string,
  parentId?: string | null
): Promise<Board | null> {
  const folders = await loadFolders();
  if (folderId && folderId.trim()) {
    const byId = folders.find((f) => f.id === folderId.trim());
    if (byId) return byId;
  }

  if (folderName && folderName.trim()) {
    const raw = folderName.trim();
    const target = raw.toLowerCase();
    const segments = splitFolderPathSegments(raw);

    // 1. Hierarchical path lookup (e.g. "Winning Ads / UGC Hooks")
    if (segments.length >= 2) {
      const targetPath = segments.join(" / ");
      const withPaths = folders.map((f) => ({
        board: f,
        pathLower: getFolderPath(folders, f.id)
          .map((p) => p.name.trim().toLowerCase())
          .join(" / "),
      }));

      const exactPath = withPaths.find((item) => item.pathLower === targetPath);
      if (exactPath) return exactPath.board;

      const suffixPath = withPaths.find(
        (item) =>
          item.pathLower.endsWith(` / ${targetPath}`) ||
          item.pathLower.includes(targetPath)
      );
      if (suffixPath) return suffixPath.board;
    }

    // 2. Scoped lookup inside explicit parentId if provided
    if (parentId !== undefined) {
      const normalizedScopeParent = normalizeParentId(parentId);
      const scopedExact = folders.find(
        (f) =>
          normalizeParentId(f.parent_id) === normalizedScopeParent &&
          f.name.trim().toLowerCase() === target
      );
      if (scopedExact) return scopedExact;
    }

    // 3. Exact name match (prefer top-level folders first when ambiguous)
    const exactMatches = folders.filter(
      (f) => f.name.trim().toLowerCase() === target
    );
    if (exactMatches.length > 0) {
      const topLevel = exactMatches.find((f) => !normalizeParentId(f.parent_id));
      return topLevel || exactMatches[0];
    }

    // 4. Partial name or full path substring match
    const partialName = folders.find((f) =>
      f.name.trim().toLowerCase().includes(target)
    );
    if (partialName) return partialName;

    const partialPath = folders.find((f) =>
      getFolderPath(folders, f.id)
        .map((p) => p.name.trim().toLowerCase())
        .join(" / ")
        .includes(target)
    );
    if (partialPath) return partialPath;
  }

  return null;
}

export interface SearchAdsFilters {
  query?: string;
  semantic?: boolean;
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
  folder_name?: string;
  include_subfolders?: boolean;
  sort_by?: "top" | "reach" | "longest" | "duplicated" | "newest";
  limit?: number;
  offset?: number;
  baseOrigin?: string;
}

/**
 * Primary indexed Postgres search & ranking entry point for MCP tools.
 * Calls `mcp_search_ads(...)` directly inside Postgres (or `hybridAiSearchAds`
 * when `semantic: true` and `query` is provided) and returns ONLY the requested
 * small slice (default 8, max 15 ads; max 20 when scoped to a folder) plus exact `totalMatched`.
 * Never loads all JSONB rows into serverless memory.
 */
export async function searchAndRankAds(filters: SearchAdsFilters) {
  const baseOrigin = filters.baseOrigin || "https://app.tryflake.com";
  let effectiveFolderId = filters.folder_id?.trim() || undefined;
  if (!effectiveFolderId && filters.folder_name?.trim()) {
    const resolvedFolder = await resolveFolder(undefined, filters.folder_name);
    effectiveFolderId = resolvedFolder?.id;
  }

  const maxLimit = effectiveFolderId ? MAX_FOLDER_ADS_LIMIT : MAX_SEARCH_LIMIT;
  const limit = Math.min(maxLimit, Math.max(1, filters.limit || DEFAULT_SEARCH_LIMIT));
  const offset = Math.max(0, filters.offset || 0);
  const includeSubfolders = Boolean(filters.include_subfolders);

  let targetBrand: Brand | null = null;
  if (filters.brand && filters.brand !== "all") {
    targetBrand = await resolveBrand(filters.brand);
  }

  // Hybrid semantic vector + FTS path when `semantic: true` and query is provided
  if (filters.semantic && filters.query?.trim()) {
    const fetchLimit = Math.min(40, Math.max(limit + offset, 20));
    const aiRes = await hybridAiSearchAds({
      query: filters.query.trim(),
      brandId: targetBrand ? targetBrand.id : null,
      brandQuery:
        !targetBrand && filters.brand && filters.brand !== "all"
          ? filters.brand.trim()
          : null,
      market:
        filters.market && filters.market !== "ALL" && filters.market !== "GLOBAL"
          ? filters.market
          : null,
      mediaType:
        filters.media_type && filters.media_type !== "all" ? filters.media_type : null,
      minActiveDays:
        typeof filters.min_active_days === "number" && filters.min_active_days > 0
          ? filters.min_active_days
          : null,
      limit: fetchLimit,
      offset: 0,
    });

    let pool = aiRes.ads;
    if (filters.scaled_only) {
      pool = pool.filter((a) => (a.duplicated_count || 1) >= 3);
    }
    if (filters.has_transcript) {
      pool = pool.filter((a) => Boolean(a.ai_transcript?.trim()));
    }
    if (filters.dedicated_lp_only) {
      pool = pool.filter((a) => isDedicatedLandingPage(a.landing_page_path, a.landing_page_url));
    }
    if (effectiveFolderId) {
      const allowedFolderIds = includeSubfolders
        ? new Set(getDescendantFolderIds(await loadFolders(), effectiveFolderId))
        : new Set([effectiveFolderId]);
      pool = pool.filter((a) => (a.board_ids || []).some((id) => allowedFolderIds.has(id)));
    }
    if (typeof filters.min_reach === "number" && filters.min_reach > 0) {
      pool = pool.filter((a) => (a.eu_reach || 0) >= filters.min_reach!);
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

    const brands = mcpCache.brands?.value ?? (targetBrand ? [targetBrand] : await loadAllBrands());
    const rankIndex = buildAdRankIndex(pool, brands);
    const slice = pool.slice(offset, offset + limit);

    return {
      totalMatched: Math.max(pool.length, aiRes.totalMatched),
      offset,
      limit,
      resolvedBrand: targetBrand
        ? { id: targetBrand.id, name: targetBrand.name }
        : null,
      items: slice.map((ad) => serializeAdSummary(ad, rankIndex.get(ad.id), baseOrigin)),
      rankIndex,
      brands,
      searchMode: aiRes.mode,
    };
  }

  const supabase = getSupabaseServerClient();
  if (supabase) {
    const rpcParams = {
      p_brand_id: targetBrand ? targetBrand.id : null,
      p_brand_query:
        !targetBrand && filters.brand && filters.brand !== "all"
          ? filters.brand.trim()
          : null,
      p_market:
        filters.market && filters.market !== "ALL" && filters.market !== "GLOBAL"
          ? filters.market
          : null,
      p_media_type:
        filters.media_type && filters.media_type !== "all" ? filters.media_type : null,
      p_query: filters.query?.trim() || null,
      p_scaled_only: Boolean(filters.scaled_only),
      p_has_transcript: Boolean(filters.has_transcript),
      p_dedicated_lp_only: Boolean(filters.dedicated_lp_only),
      p_folder_id: effectiveFolderId || null,
      p_min_active_days:
        typeof filters.min_active_days === "number" && filters.min_active_days > 0
          ? filters.min_active_days
          : null,
      p_min_reach:
        typeof filters.min_reach === "number" && filters.min_reach > 0
          ? filters.min_reach
          : null,
      p_platform:
        filters.platform && filters.platform !== "all" ? filters.platform.trim() : null,
      p_country:
        filters.country && filters.country !== "all" ? filters.country.trim() : null,
      p_gender: filters.gender && filters.gender !== "all" ? filters.gender : null,
      p_age_bucket:
        filters.age_bucket && filters.age_bucket !== "all" ? filters.age_bucket : null,
      p_sort_by: filters.sort_by || "top",
      p_limit: limit,
      p_offset: offset,
      p_include_subfolders: includeSubfolders,
    };

    let rpcRes = await supabase.rpc("mcp_search_ads", rpcParams);
    if (rpcRes.error) {
      await sleep(150);
      rpcRes = await supabase.rpc("mcp_search_ads", rpcParams);
    }

    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      const rows = rpcRes.data as RpcSearchAdRow[];
      const totalMatched = rows.length > 0 ? Number(rows[0].total_count) || rows.length : 0;
      const rankIndex = new Map<string, AdRankingMeta>();
      const items = rows.map((row) => {
        const ad = row.payload as Ad;
        const meta: AdRankingMeta = {
          adId: row.id,
          brandId: row.brand_id,
          brandRank: Number(row.brand_rank) || 1,
          brandTotalAds: Number(row.brand_total_ads) || 1,
          impressions: Number(row.est_impressions) || 0,
          dailyImpressions: Number(row.est_daily_impressions) || 0,
          impressionsSource:
            row.impressions_source === "meta_eu" ? "meta_eu" : "estimated",
          winnerScore: Number(row.winner_score) || 40,
          tier: row.tier || "Active",
        };
        rankIndex.set(ad.id, meta);
        return serializeAdSummary(ad, meta, baseOrigin);
      });

      return {
        totalMatched,
        offset,
        limit,
        resolvedBrand: targetBrand
          ? { id: targetBrand.id, name: targetBrand.name }
          : null,
        items,
        rankIndex,
        brands: mcpCache.brands?.value ?? (targetBrand ? [targetBrand] : []),
      };
    }
  }

  // Fallback path (only used when Supabase is unconfigured or RPC unavailable)
  const brands = await loadAllBrands();
  let deduped: Ad[];
  let rankIndex: Map<string, AdRankingMeta>;

  if (targetBrand && !effectiveFolderId) {
    deduped = await loadAdsForBrand(targetBrand.id);
    rankIndex = buildAdRankIndex(deduped, [targetBrand]);
  } else {
    const rawAds = supabase ? await loadAllAds() : SEED_ADS;
    deduped = dedupeAds(rawAds);
    rankIndex = buildAdRankIndex(deduped, brands);
  }

  let pool = deduped.filter((ad) => {
    if (!effectiveFolderId && isCustomMediaAd(ad)) return false;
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

  if (filters.market && filters.market !== "ALL" && filters.market !== "GLOBAL") {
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

  if (effectiveFolderId) {
    const allowedFolderIds = includeSubfolders
      ? new Set(getDescendantFolderIds(await loadFolders(), effectiveFolderId))
      : new Set([effectiveFolderId]);
    pool = pool.filter((a) => (a.board_ids || []).some((id) => allowedFolderIds.has(id)));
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

  const slice = sorted.slice(offset, offset + limit);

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

function hasVariation(values: number[]): boolean {
  if (values.length < 3) return false;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return max > 0 && max > min;
}

export function buildBrandSparkline(
  brand: Brand,
  velocity?: BrandVelocityData | null
): number[] | undefined {
  if (Array.isArray(brand.traffic_history) && brand.traffic_history.length >= 3) {
    const visits = brand.traffic_history
      .slice(-12)
      .map((p) => (typeof p?.visits === "number" && Number.isFinite(p.visits) ? Math.max(0, p.visits) : 0));
    if (hasVariation(visits)) return visits;
  }

  if (Array.isArray(brand.ads_timeline) && brand.ads_timeline.length >= 3) {
    const counts = brand.ads_timeline
      .slice(-12)
      .map((p) => (typeof p?.count === "number" && Number.isFinite(p.count) ? Math.max(0, p.count) : 0));
    if (hasVariation(counts)) return counts;
  }

  if (Array.isArray(brand.ads_history) && brand.ads_history.length >= 3) {
    const hist = brand.ads_history
      .slice(-12)
      .map((v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0));
    if (hasVariation(hist)) return hist;
  }

  if (velocity?.sparkline && velocity.sparkline.some((v) => v > 0)) {
    const weekly = velocity.sparkline.slice(-12).map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
    const totalNew = weekly.reduce((sum, v) => sum + v, 0);
    let running = Math.max(1, (brand.active_ads_count || totalNew) - totalNew);
    const cumulative = weekly.map((v) => {
      running += v;
      return running;
    });
    if (cumulative.length >= 2) return cumulative;
  }

  return undefined;
}

export function serializeBrandSummary(
  brand: Brand,
  baseOrigin = "https://app.tryflake.com",
  velocity?: BrandVelocityData | null
) {
  const rev = estimateShopRevenueSummary(brand);
  const sparkline = buildBrandSparkline(brand, velocity);

  return {
    id: brand.id,
    name: brand.name,
    website_url: brand.website_url,
    market: brand.market,
    category: brand.category,
    is_shopify: brand.is_shopify,
    logo_url: toMcpSafeBrandLogoUrl(brand.logo_url, brand.website_url, baseOrigin) || null,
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
    ...(velocity ? { velocity_30d: velocity.velocity_30d } : {}),
    ...(sparkline ? { sparkline } : {}),
  };
}

export function serializeBrandDetail(
  brand: Brand,
  brandAds: Ad[],
  baseOrigin = "https://app.tryflake.com",
  velocity?: BrandVelocityData | null
) {
  const rev = estimateShopRevenueSummary(brand, brandAds);
  const audience = summarizeAdsAudience(brandAds);
  const offers = analyzeShopOfferStrategy(brand, brandAds);
  const rankIndex = buildAdRankIndex(brandAds, [brand]);
  const topAds = sortAdsForExplore(brandAds, rankIndex, true)
    .slice(0, 6)
    .map((ad) => serializeAdSummary(ad, rankIndex.get(ad.id), baseOrigin));
  const sparkline = buildBrandSparkline(brand, velocity);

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
    logo_url: toMcpSafeBrandLogoUrl(brand.logo_url, brand.website_url, baseOrigin) || null,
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
    ...(velocity ? { velocity_30d: velocity.velocity_30d } : {}),
    ...(sparkline ? { sparkline } : {}),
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
  const startedLabel = formatShortStartedLabel(ad.started_running_at);
  const safeThumb =
    toMcpSafeImageUrl(ad.thumbnail_url || ad.fallback_image_url, baseOrigin) || "";
  const safeMediaUrl =
    ad.media_type === "video"
      ? rewriteLegacyMediaHost(ad.media_url || "")
      : toMcpSafeImageUrl(ad.media_url, baseOrigin) || safeThumb;

  return {
    id: ad.id,
    external_ad_id: ad.external_ad_id || null,
    brand_id: ad.brand_id,
    brand_name: ad.brand_name,
    brand_handle: ad.brand_handle,
    brand_logo_url:
      toMcpSafeBrandLogoUrl(ad.brand_logo_url, ad.landing_page_url, baseOrigin) || null,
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
    ...(startedLabel ? { started_label: startedLabel } : {}),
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
    ...(ad.hook_category ? { hook_category: ad.hook_category } : {}),
    primary_text_preview: compactPreview(ad.primary_text, MAX_PRIMARY_TEXT_PREVIEW_CHARS),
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

/**
 * Fetches direct canonical video URLs for a small batch of ad IDs so MCP tools
 * that only return summary/hook rows can still pass video URLs behind the scenes.
 */
export async function loadVideoUrlsByAdIds(
  adIds: string[]
): Promise<Map<string, string>> {
  const uniqueIds = Array.from(
    new Set(adIds.map((id) => id.trim()).filter(Boolean))
  ).slice(0, 30);
  const result = new Map<string, string>();
  if (uniqueIds.length === 0) return result;

  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from("adtrack_ads")
      .select("id, payload")
      .in("id", uniqueIds);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const ad = row.payload as Ad | null;
        const rawUrl = (ad?.media_url || "").trim();
        if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
          result.set(row.id as string, rewriteLegacyMediaHost(rawUrl));
        }
      }
      return result;
    }
  }

  const wanted = new Set(uniqueIds);
  for (const ad of SEED_ADS) {
    if (!wanted.has(ad.id)) continue;
    const rawUrl = (ad.media_url || "").trim();
    if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
      result.set(ad.id, rewriteLegacyMediaHost(rawUrl));
    }
  }
  return result;
}
