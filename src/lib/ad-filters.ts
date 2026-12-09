import type { Ad, Brand } from "./types";
import { COUNTRY_META } from "./audience-insights";
import { adMatchesAgeBucket, summarizeAdAudience } from "./audience-insights";
import { detectSeasonalSale } from "./seasonal-sales";
import { getActiveDays } from "./url-parser";

/**
 * Shared ad filter model used by the Ads explorer and the Folders view, so
 * both screens offer the exact same filters with the exact same matching.
 */
export type MediaFilterValue = "all" | "video" | "image" | "carousel";
export type FunnelFilterValue = "all" | "TOF" | "MOF" | "BOF";
export type GenderFilterValue = "all" | "Women" | "Men" | "All";
export type AgeFilterValue = "all" | "18-24" | "25-34" | "35-44" | "45-54" | "55+";
export type MinReachFilterValue = "all" | "10k" | "50k" | "100k" | "500k";
export type TimeFilterValue = "all" | "7d" | "30d" | "90d";

export interface AdFilters {
  country: string;
  media: MediaFilterValue;
  platform: string;
  creativeFormat: string;
  funnel: FunnelFilterValue;
  awareness: string;
  seasonal: string;
  gender: GenderFilterValue;
  age: AgeFilterValue;
  minReach: MinReachFilterValue;
  scaledOnly: boolean;
  time: TimeFilterValue;
  brand: string;
}

export const DEFAULT_AD_FILTERS: AdFilters = {
  country: "all",
  media: "all",
  platform: "all",
  creativeFormat: "all",
  funnel: "all",
  awareness: "all",
  seasonal: "all",
  gender: "all",
  age: "all",
  minReach: "all",
  scaledOnly: false,
  time: "all",
  brand: "all",
};

/** Filters that live inside the "Filters" popover (the rest have their own dropdown). */
export const ADVANCED_FILTER_KEYS = [
  "platform",
  "creativeFormat",
  "funnel",
  "awareness",
  "seasonal",
  "gender",
  "age",
  "minReach",
  "scaledOnly",
] as const satisfies ReadonlyArray<keyof AdFilters>;

export function countActiveFilters(
  filters: AdFilters,
  keys: ReadonlyArray<keyof AdFilters> = ADVANCED_FILTER_KEYS
): number {
  let n = 0;
  for (const key of keys) {
    if (filters[key] !== DEFAULT_AD_FILTERS[key]) n++;
  }
  return n;
}

export const PLATFORM_OPTIONS = [
  { id: "all", label: "Alle" },
  { id: "Facebook", label: "Facebook" },
  { id: "Instagram", label: "Instagram" },
  { id: "Messenger", label: "Messenger" },
  { id: "Threads", label: "Threads" },
] as const;

export const CREATIVE_FORMAT_OPTIONS = [
  "UGC",
  "AI UGC",
  "AI Drama",
  "Claymation",
  "Pixar / 3D Animation",
  "Cartoon",
  "Realistic AI",
  "Founder Ad",
  "Offer Ad",
  "Product Demo",
  "Before & After",
  "Us vs Them",
] as const;

export const AWARENESS_OPTIONS = [
  "Unaware",
  "Problem Aware",
  "Solution Aware",
  "Product Aware",
  "Most Aware",
] as const;

export const MEDIA_OPTIONS = [
  { id: "all", label: "All formats" },
  { id: "video", label: "Video" },
  { id: "image", label: "Image" },
  { id: "carousel", label: "Carousel" },
] as const;

export const TIME_OPTIONS = [
  { id: "all", label: "All time" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
] as const;

// ---------------------------------------------------------------------------
// Countries
// ---------------------------------------------------------------------------

/** Every ISO 3166-1 alpha-2 country / territory code. */
export const ALL_COUNTRY_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG " +
  "UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW"
).split(" ");

export function countryFlag(code: string): string {
  const clean = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return "🌍";
  return String.fromCodePoint(...[...clean].map((ch) => 127397 + ch.charCodeAt(0)));
}

let regionNames: Intl.DisplayNames | null | undefined;
export function countryName(code: string): string {
  const clean = code.trim().toUpperCase();
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["da"], { type: "region" });
    } catch {
      regionNames = null;
    }
  }
  if (clean === "XK") return "Kosovo";
  try {
    const name = regionNames?.of(clean);
    if (name && name !== clean) return name;
  } catch {
    // fall through
  }
  return COUNTRY_META[clean]?.name || clean;
}

/** Country codes an ad is shown/targeted in (Meta targeting + reach breakdown + market). */
export function getAdCountryCodes(ad: Ad): Set<string> {
  const codes = new Set<string>();
  for (const c of ad.targeted_countries || []) if (c) codes.add(c.toUpperCase());
  for (const b of ad.audience_breakdown || []) if (b.country) codes.add(b.country.toUpperCase());
  if (ad.market === "DK") codes.add("DK");
  if (ad.market === "US") codes.add("US");
  return codes;
}

export function adMatchesCountry(ad: Ad, code: string): boolean {
  if (!code || code === "all") return true;
  return getAdCountryCodes(ad).has(code.toUpperCase());
}

/** Ad counts per country, for showing next to each country in the dropdown. */
export function countAdsByCountry(ads: Ad[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ad of ads) {
    for (const code of getAdCountryCodes(ad)) {
      counts.set(code, (counts.get(code) || 0) + 1);
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function isRealCarousel(ad: Ad): boolean {
  return (
    ad.media_type === "carousel" &&
    Array.isArray(ad.carousel_cards) &&
    ad.carousel_cards.length >= 2
  );
}

export function adMatchesMedia(ad: Ad, media: MediaFilterValue): boolean {
  if (media === "all") return true;
  const carousel = isRealCarousel(ad);
  if (media === "carousel") return carousel;
  if (media === "video") return ad.media_type === "video" && !carousel;
  return ad.media_type !== "video" && !carousel;
}

const REACH_THRESHOLDS: Record<Exclude<MinReachFilterValue, "all">, number> = {
  "10k": 10_000,
  "50k": 50_000,
  "100k": 100_000,
  "500k": 500_000,
};

/** True when the ad passes every filter in `filters`. */
export function adMatchesFilters(ad: Ad, filters: AdFilters): boolean {
  if (filters.brand !== "all" && ad.brand_id !== filters.brand) return false;
  if (!adMatchesCountry(ad, filters.country)) return false;
  if (!adMatchesMedia(ad, filters.media)) return false;
  if (filters.platform !== "all" && !(ad.platforms || []).includes(filters.platform)) {
    return false;
  }
  if (filters.creativeFormat !== "all") {
    const cf = (ad.ai_analysis?.creative_format || "").toLowerCase();
    if (cf !== filters.creativeFormat.toLowerCase()) return false;
  }
  if (filters.funnel !== "all") {
    if ((ad.ai_analysis?.funnel_stage || "").toUpperCase() !== filters.funnel) return false;
  }
  if (filters.awareness !== "all") {
    const aw = (ad.ai_analysis?.awareness_level || "").toLowerCase();
    if (aw !== filters.awareness.toLowerCase()) return false;
  }
  if (filters.seasonal !== "all") {
    const tag = detectSeasonalSale(ad);
    if (filters.seasonal === "any" ? !tag : tag !== filters.seasonal) return false;
  }
  if (filters.time !== "all") {
    const days = getActiveDays(ad.started_running_at);
    const max = filters.time === "7d" ? 7 : filters.time === "30d" ? 30 : 90;
    if (days > max) return false;
  }
  if (filters.gender !== "all") {
    const aud = summarizeAdAudience(ad);
    if (!aud.hasBreakdown && !aud.targetGender) return false;
    if (aud.dominantGender !== filters.gender) return false;
  }
  if (filters.age !== "all" && !adMatchesAgeBucket(ad, filters.age)) return false;
  if (filters.minReach !== "all") {
    if ((ad.eu_reach || 0) < REACH_THRESHOLDS[filters.minReach]) return false;
  }
  if (filters.scaledOnly && (ad.duplicated_count || 1) < 3) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Trending: new ads (≤30 days) that are gaining reach fastest / being scaled
// ---------------------------------------------------------------------------

export const TRENDING_MAX_DAYS = 30;

export function trendingScore(ad: Ad): number {
  if (ad.is_active === false) return 0;
  const days = getActiveDays(ad.started_running_at);
  if (!Number.isFinite(days) || days > TRENDING_MAX_DAYS) return 0;
  const reachPerDay = (ad.eu_reach || 0) / Math.max(1, days);
  const scaling = 1 + 0.35 * Math.max(0, (ad.duplicated_count || 1) - 1);
  // Small floor so brand-new ads without reach data still rank by scaling
  return (reachPerDay + 50) * scaling;
}

export function selectTrendingAds(ads: Ad[]): Ad[] {
  return ads
    .map((ad) => ({ ad, score: trendingScore(ad) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.ad);
}

// ---------------------------------------------------------------------------
// Shops: country + trending
// ---------------------------------------------------------------------------

/** Countries a shop is based in or sells to (origin, market, traffic, ad targeting). */
export function getBrandCountryCodes(brand: Brand): Set<string> {
  const codes = new Set<string>();
  const add = (c?: string) => {
    const clean = (c || "").trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(clean)) codes.add(clean);
  };
  add(brand.country_code);
  add(brand.origin_country);
  if (brand.market === "DK" || brand.market === "US") add(brand.market);
  for (const c of brand.visitor_countries || []) add(c.code);
  for (const c of brand.targeted_countries || []) add(c.code);
  return codes;
}

export function countBrandsByCountry(brands: Brand[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const b of brands) {
    for (const code of getBrandCountryCodes(b)) counts.set(code, (counts.get(code) || 0) + 1);
  }
  return counts;
}

/**
 * Trending shops: launching many new ads in the last 30 days, boosted by
 * traffic growth. 0 means not trending.
 */
export function shopTrendingScore(brand: Brand, brandAds: Ad[]): number {
  let fresh = 0;
  for (const ad of brandAds) {
    if (ad.is_active === false) continue;
    if (getActiveDays(ad.started_running_at) <= TRENDING_MAX_DAYS) fresh++;
  }
  const growth = brand.traffic_growth_pct ?? 0;
  if (fresh === 0 && growth <= 0) return 0;
  return (fresh + 1) * (1 + Math.max(-0.5, growth / 100));
}
