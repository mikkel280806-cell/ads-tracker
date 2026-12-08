export interface McpShopSummary {
  id: string;
  name: string;
  website_url: string;
  market: string;
  category: string;
  is_shopify: boolean;
  logo_url?: string | null;
  storefront_image_url?: string | null;
  avatar_initials?: string;
  avatar_color?: string;
  active_ads_count: number;
  monthly_visits: number;
  traffic_source?: string | null;
  traffic_growth_pct?: number | null;
  tranco_rank?: number | null;
  est_monthly_revenue_dkk: number;
  formatted_monthly_revenue: string;
  estimated_aov_dkk: string;
  trustpilot_score?: number | null;
  trustpilot_reviews?: number | null;
  pixels_count: number;
  shopify_apps_count: number;
  pixels?: string[];
  shopify_apps?: string[];
  discovered_funnels_count: number;
  meta_ad_library_url?: string | null;
  velocity_30d?: number | null;
  sparkline?: number[];
}

export interface McpAdSummary {
  id: string;
  external_ad_id?: string | null;
  brand_id: string;
  brand_name: string;
  brand_handle?: string;
  brand_logo_url?: string | null;
  brand_avatar_initials?: string;
  brand_avatar_color?: string;
  market: string;
  source_url?: string;
  media_type: "video" | "image" | "carousel";
  display_format?: string | null;
  aspect_ratio?: string;
  duration_seconds?: number | null;
  active_days: number;
  started_running_at: string;
  duplicated_count: number;
  brand_rank?: number | null;
  winner_score?: number | null;
  tier?: string | null;
  eu_reach?: number | null;
  impressions?: number | null;
  est_spend_dkk?: number | null;
  est_daily_spend_dkk?: number | null;
  headline: string;
  hook_0_3s?: string | null;
  hook_category?: string | null;
  started_label?: string | null;
  primary_text_preview: string;
  has_transcript: boolean;
  cta_text: string;
  landing_page_url: string;
  has_dedicated_lp: boolean;
  platforms: string[];
  media_url: string;
  thumbnail_url: string;
  carousel_cards_count?: number;
  board_ids: string[];
  user_notes?: string;
  is_favorite?: boolean;
}

export interface McpFolder {
  id: string;
  name: string;
  description: string;
  accent_color: string;
  parent_id?: string | null;
  path?: string;
  depth?: number;
  child_folders_count?: number;
  created_at: string;
  saved_ads_count?: number;
  total_ads_count?: number;
  preview_ads?: Array<{
    id: string;
    brand_name: string;
    media_type: string;
    headline: string;
    thumbnail_url?: string;
  }>;
}

export interface McpAdAiAnalysis {
  scores: {
    curiosity: number;
    empowerment: number;
    achievement: number;
    fear: number;
    urgency: number;
    nurturance: number;
  };
  content_style: string;
  creative_format?: string;
  visual_style?: string[];
  is_ai_generated?: "yes" | "no" | "uncertain";
  funnel_stage?: "TOF" | "MOF" | "BOF";
  awareness_level?:
    | "Unaware"
    | "Problem Aware"
    | "Solution Aware"
    | "Product Aware"
    | "Most Aware";
  scene_description?: string;
  visual_tags?: string[];
  creative_target: string;
  persona: {
    age_range: string;
    gender: "Woman" | "Man" | "All";
    summary: string;
  };
  hook_type: string;
  visual_hook: string;
  semantic_summary: string;
  key_takeaways: string[];
  model: string;
  analyzed_at: string;
}

export interface McpShopDetail {
  id: string;
  name: string;
  handle?: string;
  logo_url?: string | null;
  storefront_image_url?: string | null;
  avatar_initials?: string;
  avatar_color?: string;
  website_url: string;
  market: string;
  language?: string;
  category: string;
  description?: string;
  is_shopify: boolean;
  shopify_theme?: string;
  meta_page_id?: string;
  meta_ad_library_url?: string;
  active_ads_count: number;
  monthly_visits: number;
  traffic_source?: string;
  traffic_growth_pct?: number;
  tranco_rank?: number;
  revenue_estimate: {
    monthly_revenue_dkk: number;
    formatted_revenue: string;
    formatted_aov: string;
    cvr_pct: number;
    has_bundles: boolean;
    aov_source: string;
    aov_note?: string;
  };
  trustpilot?: { score: number; reviews: number | null } | null;
  pixels: string[];
  shopify_apps: string[];
  top_products: Array<{
    id?: string;
    title: string;
    price?: string;
    compare_at_price?: string;
    currency?: string;
    image_url?: string;
    url?: string;
    review_count?: number;
  }>;
  latest_products: Array<{
    id?: string;
    title: string;
    price?: string;
    currency?: string;
    image_url?: string;
    url?: string;
  }>;
  discovered_landing_pages: Array<{
    path: string;
    url: string;
    title?: string;
    kind: string;
  }>;
  media_mix: {
    total_unique_ads: number;
    video: number;
    image: number;
    carousel: number;
    transcribed_videos: number;
  };
  audience_summary?: {
    headline: string;
    total_eu_reach: number;
    dominant_gender: string;
    female_pct: number;
    male_pct: number;
    core_age_span?: string | null;
    top_countries: Array<{ code: string; flag: string; name: string; pct: number; reach: number }>;
  } | null;
  offer_strategy: {
    primary_stack: string;
    levers: Array<{
      id: string;
      label: string;
      detail: string;
      ad_count: number;
      ad_pct: number;
      store_signal: boolean;
    }>;
    tested_claims: Array<{ tag: string; text: string; ad_id: string }>;
  };
  top_5_ads: McpAdSummary[];
  velocity_30d?: number | null;
  sparkline?: number[];
  last_synced_at: string;
}

export interface McpAdDetail {
  id: string;
  external_ad_id?: string | null;
  brand_id: string;
  brand_name: string;
  brand_handle?: string;
  brand_logo_url?: string | null;
  brand_avatar_initials?: string;
  brand_avatar_color?: string;
  brand_website_url?: string;
  market: string;
  source_type: string;
  source_url: string;
  media_type: "video" | "image" | "carousel";
  display_format?: string | null;
  aspect_ratio?: string;
  duration_seconds?: number | null;
  media_url: string;
  audio_url?: string | null;
  thumbnail_url: string;
  carousel_cards?: Array<{
    media_type: "video" | "image";
    media_url: string;
    thumbnail_url: string;
    headline?: string;
    body?: string;
    cta_text?: string;
    landing_page_url?: string;
  }> | null;
  headline: string;
  primary_text: string;
  link_description?: string | null;
  cta_text: string;
  landing_page_url: string;
  landing_page_path?: string | null;
  is_dedicated_lp: boolean;
  is_active: boolean;
  started_running_at: string;
  active_days: number;
  duplicated_count: number;
  platforms: string[];
  ranking?: {
    brandRank: number;
    brandTotalAds: number;
    impressions: number;
    dailyImpressions: number;
    impressionsSource: string;
    winnerScore: number;
    tier: string;
  } | null;
  spend_dkk?: {
    totalDkk: number;
    dailyDkk: number;
    formattedTotal: string;
    formattedDaily: string;
  } | null;
  transcript?: string | null;
  hook_0_3s?: string | null;
  ai_analysis?: McpAdAiAnalysis | null;
  creative_analysis?: {
    activeDays: number;
    scalingTier: string;
    scalingReason: string;
    hookCategory: string;
    funnelType: string;
    offers: string[];
    socialProof: string[];
    wordCount: number;
    copyStyle: string;
  } | null;
  audience?: {
    headline: string;
    totalReach: number;
    femalePct: number;
    malePct: number;
    coreAgeSpan?: string | null;
    countries: Array<{ code: string; flag: string; name: string; pct: number }>;
  } | null;
  tags: string[];
  user_notes: string;
  is_favorite: boolean;
  folders: Array<{ id: string; name: string; path?: string }>;
  all_folders?: McpFolder[];
}

export type FlakeViewPayload =
  | {
      view: "overview" | "workspace";
      app_url: string;
      initial_tab?: "overview" | "shops" | "ads" | "folders";
      connectors: Record<string, unknown>;
      totals: {
        shops_total: number;
        shops_dk: number;
        shops_us_global: number;
        unique_ads_total: number;
        unique_ads_dk: number;
        unique_ads_us_global: number;
        folders_total: number;
        by_format: {
          video: number;
          image: number;
          carousel: number;
          with_transcript: number;
          with_dedicated_lp: number;
        };
      };
      top_10_shops: McpShopSummary[];
      folders: McpFolder[];
      top_ads?: McpAdSummary[];
    }
  | {
      view: "shops";
      app_url: string;
      total_matched: number;
      returned: number;
      filters: {
        market?: string;
        query?: string;
        pixel?: string;
        shopify_app?: string;
        sort_by?: string;
      };
      shops: McpShopSummary[];
    }
  | {
      view: "shop_detail";
      app_url: string;
      shop: McpShopDetail;
      folders?: McpFolder[];
    }
  | {
      view: "ads" | "leaderboard";
      app_url: string;
      total_matched: number;
      offset: number;
      limit: number;
      resolved_brand?: { id: string; name: string } | null;
      filters: {
        query?: string;
        brand?: string;
        market?: string;
        media_type?: string;
        scaled_only?: boolean;
        dedicated_lp_only?: boolean;
        sort_by?: string;
        folder_id?: string;
      };
      ads: McpAdSummary[];
      folders: McpFolder[];
    }
  | {
      view: "ad_detail";
      app_url: string;
      ad: McpAdDetail;
      focus_section?: "overview" | "analysis";
      analysis_notice?: string | null;
    }
  | {
      view: "hooks_funnels";
      app_url: string;
      scope: { brand_id?: string; brand_name?: string; market?: string };
      total_ads_scanned: number;
      spoken_hooks: Array<{
        ad_id: string;
        brand_name: string;
        brand_logo_url?: string | null;
        hook: string;
        hook_category?: string | null;
        started_label?: string | null;
        started_running_at?: string | null;
        active_days: number;
        duplicated_count: number;
        brand_rank?: number | null;
        media_type: string;
      }>;
      dedicated_landing_pages: Array<{
        url: string;
        path: string;
        funnel_type: string;
        ads_count: number;
        total_variants: number;
        brands: string[];
        sample_ad_ids: string[];
      }>;
      discovered_sitemap_funnels?: Array<{
        path: string;
        url: string;
        title?: string;
        kind: string;
      }>;
    }
  | {
      view: "compare";
      app_url: string;
      shops: Array<{
        id: string;
        name: string;
        website_url: string;
        logo_url?: string | null;
        market: string;
        active_ads_count: number;
        unique_ads_in_db: number;
        monthly_visits: number;
        est_monthly_revenue_dkk: number;
        formatted_revenue: string;
        formatted_aov: string;
        trustpilot_score?: number | null;
        trustpilot_reviews?: number | null;
        media_mix: { video: number; image: number; carousel: number };
        offer_stack: string;
        audience_headline?: string | null;
        pixels: string[];
        shopify_apps: string[];
        category?: string | null;
        velocity_30d?: number | null;
        sparkline?: number[];
      }>;
      tech_overlap: {
        shared_pixels: string[];
        shared_shopify_apps: string[];
      };
    }
  | {
      view: "folders";
      app_url: string;
      total_folders: number;
      folders: McpFolder[];
    }
  | {
      view: "folder_ads";
      app_url: string;
      folder: McpFolder;
      breadcrumb?: Array<{ id: string; name: string }>;
      subfolders?: McpFolder[];
      total_ads: number;
      ads: McpAdSummary[];
      folders: McpFolder[];
    }
  | {
      view: "folder_action";
      app_url: string;
      ok: boolean;
      action: "created" | "updated" | "moved" | "deleted";
      folder?: McpFolder;
      folder_id?: string;
      folders?: McpFolder[];
    }
  | {
      view: "save_ad_action";
      app_url: string;
      ok: boolean;
      action: "add" | "remove";
      ad_id: string;
      ad?: McpAdSummary;
      folder: { id: string; name: string; path?: string };
      board_ids: string[];
      folders: McpFolder[];
    }
  | {
      view: "notes_action";
      app_url: string;
      ok: boolean;
      ad_id: string;
      ad?: McpAdSummary;
      user_notes: string;
      tags: string[];
      is_favorite: boolean;
    }
  | {
      view: "lp_audit";
      app_url: string;
      audit: {
        url: string;
        finalUrl: string;
        httpStatus: number;
        responseMs: number;
        title?: string;
        h1?: string;
        description?: string;
        price?: string;
        currency?: string;
        funnelType: string;
        conversionSignals: string[];
      };
    }
  | {
      view: "transcript";
      app_url: string;
      ad_id?: string;
      ad?: McpAdSummary;
      provider: string;
      cached?: boolean;
      transcript: string;
      hook: string;
      durationSec?: number;
    }
  | {
      view: "scout_result";
      app_url: string;
      query: string;
      saved_to_catalog: boolean;
      discovered: {
        isShopify: boolean;
        productsFound: number;
        pixelsFound: number;
        shopifyAppsFound: number;
        metaPageId: string | null;
        activeAdsCount: number;
        adsImported: number;
        trancoRank: number | null;
      };
      brand: McpShopSummary;
      sample_ads: McpAdSummary[];
    }
  | {
      view: "import_result";
      app_url: string;
      url: string;
      scrapedLive: boolean;
      ads: McpAdSummary[];
      saved_to_supabase: boolean;
      folder?: { id: string; name: string; path?: string } | null;
    }
  | {
      view: "error";
      app_url: string;
      error: string;
      tool?: string;
    };

export type CallToolFn = (
  name: string,
  args: Record<string, unknown>,
  options?: { pushHistory?: boolean; stayOnView?: boolean }
) => Promise<FlakeViewPayload | null>;

export type OpenLinkFn = (url: string) => void;
export type SendMessageFn = (text: string) => Promise<void>;

export interface AppActionsContext {
  callTool: CallToolFn;
  openLink: OpenLinkFn;
  sendMessage?: SendMessageFn;
  canMessage: boolean;
  toast: (msg: string) => void;
}

export function fmtCompact(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000).toLocaleString("da-DK")}K`;
  return n.toLocaleString("da-DK");
}

export function fmtFullDkk(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  return `${Math.round(n).toLocaleString("da-DK")} kr.`;
}

export function cleanHost(url?: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function medalStyle(rank?: number | null): "gold" | "silver" | "bronze" | null {
  if (rank === 1) return "gold";
  if (rank === 2) return "silver";
  if (rank === 3) return "bronze";
  return null;
}

export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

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
];

export function fmtShortDate(
  startedLabel?: string | null,
  isoDate?: string | null,
  activeDays?: number | null
): string {
  if (startedLabel && startedLabel.trim()) return startedLabel.trim();
  if (isoDate) {
    const d = new Date(isoDate);
    if (!Number.isNaN(d.getTime())) {
      return `${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
    }
  }
  if (typeof activeDays === "number" && activeDays > 0) {
    return `${activeDays}d`;
  }
  return "";
}

export function inferHookCategory(
  explicit?: string | null,
  hook?: string | null
): string {
  if (explicit && explicit.trim()) return explicit.trim();
  const h = (hook || "").toLowerCase();
  if (!h) return "0–3s spoken hook";
  if (h.includes("?") || /^(har du|ved du|hvorfor|hvordan|why|have you|do you|did you|ever )/.test(h)) {
    return "Question hook";
  }
  if (/(year ago|days ago|before|efter|før|uge|måned|routine|forvandl|changed)/.test(h)) {
    return "Before/after hook";
  }
  if (/(stop|aldri|never|mistake|fejl|problem|træt af|tired of|pain|ondt|struggl)/.test(h)) {
    return "Pain-point hook";
  }
  if (/(dermatolog|læge|doctor|expert|certified|tusind|thousand|anmeld|review|solgt|sold)/.test(h)) {
    return "Authority & proof hook";
  }
  if (/(hemmelighed|secret|hack|trick|game changer|swiss army|bedste|best|favorite|favorit)/.test(h)) {
    return "Curiosity & claim hook";
  }
  return "0–3s spoken hook";
}

const HIDDEN_SYSTEM_TAGS = new Set([
  "dk",
  "us",
  "eu",
  "global",
  "custom-import",
  "custom-upload",
  "instagram",
  "manual",
  "meta_ad_library",
]);

export function isUserVisibleTag(tag: string): boolean {
  const clean = tag.trim().replace(/^#/, "").toLowerCase();
  if (!clean) return false;
  return !HIDDEN_SYSTEM_TAGS.has(clean);
}

/**
 * Formats dense voiceover transcripts or ad copy into crisp, readable paragraphs
 * (preserving existing paragraph breaks, or grouping 2–3 sentences per paragraph).
 */
export function formatReadableScript(raw?: string | null): string[] {
  const normalized = (raw || "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  const explicitParagraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);

  if (explicitParagraphs.length > 1) {
    return explicitParagraphs;
  }

  // Respect single-newline stanza structure if there are explicit short line breaks
  const singleLines = normalized
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (singleLines.length >= 2 && singleLines.length <= 12) {
    return singleLines;
  }

  const singleBlock = normalized.replace(/\s+/g, " ");
  const sentences = singleBlock
    .split(/(?<=[.!?…])\s+(?=[A-ZÆØÅ0-9"“„(])/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 2) {
    return [singleBlock];
  }

  const out: string[] = [];
  let bucket: string[] = [];
  let bucketChars = 0;

  for (const s of sentences) {
    bucket.push(s);
    bucketChars += s.length;
    if (bucket.length >= 3 || (bucket.length >= 2 && bucketChars >= 165)) {
      out.push(bucket.join(" "));
      bucket = [];
      bucketChars = 0;
    }
  }
  if (bucket.length > 0) {
    out.push(bucket.join(" "));
  }
  return out;
}
