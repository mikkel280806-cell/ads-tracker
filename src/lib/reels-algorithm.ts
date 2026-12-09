import type { AdRankingMeta } from "./ad-ranking";
import { detectSeasonalSale, getSeasonalRelevance } from "./seasonal-sales";
import type { Ad, Brand } from "./types";
import { getActiveDays, isVideoMediaUrl } from "./url-parser";

export type ReelsTab = "for-you" | "trending" | "new";

export type ReelsInteractionType =
  | "skip"
  | "watch"
  | "complete"
  | "like"
  | "save"
  | "inspect"
  | "share";

export interface ReelsTasteProfile {
  updatedAt: number;
  brands: Record<string, number>;
  categories: Record<string, number>;
  styles: Record<string, number>;
  markets: Record<string, number>;
  formats: Record<string, number>;
  seenAt: Record<string, number>;
}

const TASTE_STORAGE_KEY = "flake_reels_taste_v1";
const HALF_LIFE_DAYS = 14;
const MAX_SEEN_ENTRIES = 1500;
const MIN_WEIGHT = -12;
const MAX_WEIGHT = 30;
const DIVERSITY_POOL_SIZE = 240;

const INTERACTION_WEIGHTS: Record<ReelsInteractionType, number> = {
  skip: -0.65,
  watch: 1.2,
  complete: 2.2,
  inspect: 2.8,
  share: 3.0,
  like: 3.5,
  save: 5.0,
};

function clampWeight(value: number): number {
  return Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, value));
}

function seededHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

function createEmptyTasteProfile(): ReelsTasteProfile {
  return {
    updatedAt: Date.now(),
    brands: {},
    categories: {},
    styles: {},
    markets: {},
    formats: {},
    seenAt: {},
  };
}

function decayMap(
  record: Record<string, number> | undefined,
  decayFactor: number
): Record<string, number> {
  if (!record || typeof record !== "object") return {};
  const next: Record<string, number> = {};
  for (const [key, raw] of Object.entries(record)) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const decayed = raw * decayFactor;
    if (Math.abs(decayed) >= 0.05) {
      next[key] = clampWeight(decayed);
    }
  }
  return next;
}

function pruneSeenAt(
  seenAt: Record<string, number> | undefined
): Record<string, number> {
  if (!seenAt || typeof seenAt !== "object") return {};
  const entries = Object.entries(seenAt)
    .filter(([, ts]) => typeof ts === "number" && Number.isFinite(ts))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SEEN_ENTRIES);
  return Object.fromEntries(entries);
}

function getAdStyleKeys(ad: Ad, brand?: Brand): string[] {
  const visualTags = Array.isArray(ad.ai_analysis?.visual_tags)
    ? ad.ai_analysis.visual_tags.slice(0, 4)
    : [];
  const keys = [
    ad.ai_analysis?.creative_format,
    ad.ai_analysis?.content_style,
    ad.ai_analysis?.funnel_stage,
    ad.ai_analysis?.awareness_level,
    ad.hook_category,
    ad.ai_angle,
    ad.ai_format,
    brand?.category,
    ...visualTags,
  ];
  const out = new Set<string>();
  for (const raw of keys) {
    const clean = (raw || "").trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return Array.from(out);
}

function getAdFormatKey(ad: Ad): "video" | "carousel" | "image" {
  if (Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2) {
    return "carousel";
  }
  if (ad.media_type === "video" || isVideoMediaUrl(ad.media_url)) {
    return "video";
  }
  return "image";
}

function bumpAffinity(
  map: Record<string, number>,
  key: string | undefined,
  delta: number
): Record<string, number> {
  const clean = (key || "").trim();
  if (!clean) return map;
  const current = map[clean] ?? 0;
  return {
    ...map,
    [clean]: clampWeight(current + delta),
  };
}

function applySignalToProfile(
  profile: ReelsTasteProfile,
  ad: Ad,
  brand: Brand | undefined,
  delta: number
): ReelsTasteProfile {
  const brands = bumpAffinity(profile.brands, ad.brand_id, delta);
  const categories = bumpAffinity(
    profile.categories,
    brand?.category?.trim().toLowerCase(),
    delta * 0.85
  );
  let styles = { ...profile.styles };
  for (const styleKey of getAdStyleKeys(ad, brand)) {
    styles = bumpAffinity(styles, styleKey, delta * 0.65);
  }
  const markets = bumpAffinity(profile.markets, ad.market, delta * 0.45);
  const formats = bumpAffinity(
    profile.formats,
    getAdFormatKey(ad),
    delta * 0.4
  );

  return {
    updatedAt: Date.now(),
    brands,
    categories,
    styles,
    markets,
    formats,
    seenAt: profile.seenAt,
  };
}

function computeTotalSignalMagnitude(profile: ReelsTasteProfile): number {
  let sum = 0;
  for (const map of [
    profile.brands,
    profile.categories,
    profile.styles,
    profile.markets,
    profile.formats,
  ]) {
    for (const val of Object.values(map)) {
      sum += Math.abs(val);
    }
  }
  return sum;
}

function saveTasteProfile(profile: ReelsTasteProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TASTE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadTasteProfile(ads: Ad[], brands: Brand[]): ReelsTasteProfile {
  let profile = createEmptyTasteProfile();

  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(TASTE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ReelsTasteProfile>;
        const updatedAt =
          typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now();
        const ageDays = Math.max(
          0,
          (Date.now() - updatedAt) / (1000 * 60 * 60 * 24)
        );
        const decayFactor = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);

        profile = {
          updatedAt: Date.now(),
          brands: decayMap(parsed.brands, decayFactor),
          categories: decayMap(parsed.categories, decayFactor),
          styles: decayMap(parsed.styles, decayFactor),
          markets: decayMap(parsed.markets, decayFactor),
          formats: decayMap(parsed.formats, decayFactor),
          seenAt: pruneSeenAt(parsed.seenAt),
        };
      }
    } catch {
      profile = createEmptyTasteProfile();
    }
  }

  const brandById = new Map(brands.map((b) => [b.id, b]));
  const isColdStart = computeTotalSignalMagnitude(profile) < 2;

  // Always incorporate saved folders & favorites (full weight on cold-start, capped gentle blend otherwise)
  const folderWeight = isColdStart ? 3.5 : 0.65;
  const favWeight = isColdStart ? 2.8 : 0.5;
  for (const ad of ads) {
    const brand = brandById.get(ad.brand_id);
    if (ad.board_ids.length > 0) {
      profile = applySignalToProfile(profile, ad, brand, folderWeight);
    } else if (ad.is_favorite) {
      profile = applySignalToProfile(profile, ad, brand, favWeight);
    }
  }

  if (isColdStart) {
    for (const brand of brands) {
      if (brand.is_tracked) {
        profile = {
          ...profile,
          brands: bumpAffinity(profile.brands, brand.id, 1.2),
          categories: bumpAffinity(
            profile.categories,
            brand.category?.trim().toLowerCase(),
            0.9
          ),
        };
      }
    }
  }

  return profile;
}

export function markAdSeen(
  profile: ReelsTasteProfile,
  adId: string,
  sessionSeenIds?: Set<string>
): ReelsTasteProfile {
  if (sessionSeenIds) {
    sessionSeenIds.add(adId);
  }
  const finalProfile: ReelsTasteProfile = {
    ...profile,
    seenAt: pruneSeenAt({
      ...profile.seenAt,
      [adId]: Date.now(),
    }),
  };
  saveTasteProfile(finalProfile);
  return finalProfile;
}

export function recordReelsInteraction(
  profile: ReelsTasteProfile,
  ad: Ad,
  brand: Brand | undefined,
  type: ReelsInteractionType,
  sessionSeenIds?: Set<string>
): ReelsTasteProfile {
  const delta = INTERACTION_WEIGHTS[type];
  const updated = applySignalToProfile(profile, ad, brand, delta);
  const nextSeenAt = pruneSeenAt({
    ...updated.seenAt,
    [ad.id]: Date.now(),
  });
  if (sessionSeenIds) {
    sessionSeenIds.add(ad.id);
  }
  const finalProfile: ReelsTasteProfile = {
    ...updated,
    seenAt: nextSeenAt,
  };
  saveTasteProfile(finalProfile);
  return finalProfile;
}

export function isReelEligibleAd(ad: Ad): boolean {
  if (ad.media_type !== "video") return false;
  if (ad.display_format === "IMAGE" || ad.display_format === "CAROUSEL") {
    return false;
  }
  const cf = ad.ai_analysis?.creative_format;
  if (cf === "Static Image" || cf === "Carousel") {
    return false;
  }
  if (
    !ad.ai_transcript &&
    /\b(static|still image|poster|flyer)\b/i.test(ad.ai_analysis?.content_style || "")
  ) {
    return false;
  }
  const hasCarousel =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2;
  if (hasCarousel) {
    return ad.carousel_cards!.every((c) => isVideoMediaUrl(c.media_url));
  }
  return isVideoMediaUrl(ad.media_url);
}

export function isAdAllowedInReelsTab(
  ad: Ad,
  tab: ReelsTab,
  now: Date = new Date()
): boolean {
  if (!isReelEligibleAd(ad)) return false;
  if (tab === "for-you") {
    return getSeasonalRelevance(detectSeasonalSale(ad), now) !== "out_of_season";
  }
  return true;
}

function getReelsFormatFitBonus(ad: Ad): number {
  const format = getAdFormatKey(ad);
  if (format === "video") {
    return ad.aspect_ratio === "9:16" ? 18 : 12;
  }
  if (format === "carousel") return 4;
  return 0;
}

function isDcoAd(ad: Ad): boolean {
  return (
    ad.display_format === "DCO" ||
    (ad.primary_text || "").trim().length < 15
  );
}

function scoreForYouAd(
  ad: Ad,
  brand: Brand | undefined,
  meta: AdRankingMeta | undefined,
  profile: ReelsTasteProfile,
  sessionSeed: number,
  sessionSeenIds?: Set<string>,
  now: Date = new Date()
): number {
  const winnerScore = meta?.winnerScore ?? 45;
  const dailyImpressions = meta?.dailyImpressions ?? 1500;
  const parsedStart = Date.parse(ad.started_running_at || ad.created_at || "");
  const activeDays = Number.isFinite(parsedStart)
    ? Math.max(1, Math.floor((now.getTime() - parsedStart) / 86_400_000))
    : Math.max(1, getActiveDays(ad.started_running_at, now.getTime()));
  const dco = isDcoAd(ad);
  const hasTranscript = (ad.ai_transcript || "").trim().length > 20;
  const hasStrongHook = Boolean(
    (ad.ai_analysis?.visual_hook || "").trim() || (ad.extracted_hook || "").trim()
  );
  const isBareOfferAd =
    ad.ai_analysis?.creative_format === "Offer Ad" && !hasTranscript;
  const offerAffinity = profile.styles["offer ad"] ?? 0;
  const seasonalRelevance = getSeasonalRelevance(detectSeasonalSale(ad), now);

  // 1. Base Quality & Creative Craft
  const qualityScore =
    winnerScore * 0.28 +
    Math.min(14, Math.log10(dailyImpressions + 10) * 3.2) +
    getReelsFormatFitBonus(ad) +
    (hasTranscript ? 6 : 0) +
    (hasStrongHook ? 3 : 0) -
    (dco ? 24 : 0) -
    (isBareOfferAd && offerAffinity <= 0 ? 7 : 0);

  // 2. Personal Affinity (-18 to +38 range)
  const brandWeight = profile.brands[ad.brand_id] ?? 0;
  const catKey = brand?.category?.trim().toLowerCase() || "";
  const categoryWeight = catKey ? (profile.categories[catKey] ?? 0) : 0;
  const styleKeys = getAdStyleKeys(ad, brand);
  const styleWeight =
    styleKeys.length > 0
      ? styleKeys.reduce((acc, k) => acc + (profile.styles[k] ?? 0), 0) /
        styleKeys.length
      : 0;
  const marketWeight = profile.markets[ad.market] ?? 0;
  const formatWeight = profile.formats[getAdFormatKey(ad)] ?? 0;

  const affinityScore =
    Math.tanh(brandWeight / 6) * 12 +
    Math.tanh(categoryWeight / 6) * 11 +
    Math.tanh(styleWeight / 6) * 9 +
    Math.tanh(marketWeight / 6) * 4 +
    Math.tanh(formatWeight / 6) * 4;

  // 3. Calendar Freshness & Seasonal Relevance
  let freshnessBonus = 0;
  if (activeDays <= 14) freshnessBonus = 10;
  else if (activeDays <= 45) freshnessBonus = 6;
  else if (activeDays <= 180 && winnerScore >= 65) freshnessBonus = 4;
  else if (activeDays > 180 && winnerScore < 55) freshnessBonus = -8;

  const seasonalScore =
    seasonalRelevance === "out_of_season"
      ? -85
      : seasonalRelevance === "in_season"
        ? 10
        : 0;

  // 4. Strong Seen Fatigue (never repeat the same ads across sessions)
  let seenPenalty = 0;
  let isUnseen = true;
  if (sessionSeenIds?.has(ad.id)) {
    seenPenalty -= 120;
    isUnseen = false;
  } else {
    const lastSeen = profile.seenAt[ad.id];
    if (lastSeen) {
      isUnseen = false;
      const hoursSinceSeen = (now.getTime() - lastSeen) / (1000 * 60 * 60);
      if (hoursSinceSeen < 48) {
        seenPenalty -= 68;
      } else if (hoursSinceSeen < 24 * 14) {
        const decay = 1 - (hoursSinceSeen - 48) / (24 * 12);
        seenPenalty -= Math.max(15, 50 * decay);
      }
    }
  }

  // 5. Fresh Session Discovery & Unseen-Brand Exploration
  const unseenBrandBonus =
    isUnseen && brandWeight === 0 && winnerScore >= 55 ? 10 : 0;
  const sessionVariance = isUnseen
    ? seededHash(`${ad.id}:${sessionSeed}`) * 14
    : 0;
  const exploreBoost = unseenBrandBonus + sessionVariance;

  return (
    qualityScore +
    affinityScore +
    freshnessBonus +
    seasonalScore +
    exploreBoost +
    seenPenalty
  );
}

function scoreTrendingAd(
  ad: Ad,
  meta: AdRankingMeta | undefined,
  sessionSeenIds?: Set<string>,
  now: Date = new Date()
): number {
  const dailyImpressions = meta?.dailyImpressions ?? 1200;
  const totalImpressions = meta?.impressions ?? 1500;
  const dups = Math.max(1, ad.duplicated_count || 1);
  const activeDays = Math.max(1, getActiveDays(ad.started_running_at, now.getTime()));
  const dco = isDcoAd(ad);
  const seasonalRelevance = getSeasonalRelevance(detectSeasonalSale(ad), now);
  const seasonalScore =
    seasonalRelevance === "out_of_season"
      ? -42
      : seasonalRelevance === "in_season"
        ? 6
        : 0;

  const dailyVelocity = Math.log10(dailyImpressions + 10) * 24;
  const duplicationVelocity = Math.log1p(Math.max(0, dups - 1)) * 20;
  const breakoutGravity =
    ((dups * 2.6 + Math.log10(totalImpressions + 10) * 2.2) /
      Math.pow(activeDays + 3, 0.72)) *
    18;

  let tierBonus = 0;
  if (meta?.tier === "Breakout Winner") tierBonus = 22;
  else if (meta?.tier === "Proven Winner") tierBonus = 10;
  else if (meta?.tier === "Top Performer") tierBonus = 5;

  const formatBonus =
    getAdFormatKey(ad) === "video"
      ? ad.aspect_ratio === "9:16"
        ? 16
        : 11
      : getAdFormatKey(ad) === "carousel"
        ? 3
        : 0;

  const seenPenalty = sessionSeenIds?.has(ad.id) ? -12 : 0;

  return (
    dailyVelocity +
    duplicationVelocity +
    breakoutGravity +
    tierBonus +
    formatBonus +
    seasonalScore -
    (dco ? 18 : 0) +
    seenPenalty
  );
}

function getNewSortKey(
  ad: Ad,
  meta: AdRankingMeta | undefined,
  now: Date = new Date()
): number {
  const parsedStart = Date.parse(ad.started_running_at || ad.created_at || "");
  const ts = Number.isFinite(parsedStart) ? parsedStart : 0;
  const hoursOld = Math.max(0, (now.getTime() - ts) / (1000 * 60 * 60));
  const isVideo = getAdFormatKey(ad) === "video";
  const dco = isDcoAd(ad);
  const seasonalRelevance = getSeasonalRelevance(detectSeasonalSale(ad), now);
  const outOfSeasonPenalty = seasonalRelevance === "out_of_season" ? -18 : 0;
  const qualityTieBreak =
    (meta?.winnerScore ?? 40) * 0.12 +
    (isVideo ? 6 : 0) -
    (dco ? 12 : 0) +
    outOfSeasonPenalty;

  // Higher score = newer, with smooth sub-day quality tie-breaking
  return -hoursOld + qualityTieBreak;
}

interface DiversityCandidate {
  ad: Ad;
  baseScore: number;
  category: string;
  creativeFormat: string;
  format: "video" | "carousel" | "image";
}

function greedyDiversitySelect(
  scoredCandidates: DiversityCandidate[],
  options: {
    brandWindow: number;
    sameBrandPenalty: number;
    brandDepthPenalty: number;
    categoryPenalty: number;
    creativeFormatPenalty?: number;
    consecutiveImagePenalty: number;
  },
  precedingTail: Ad[] = []
): Ad[] {
  if (scoredCandidates.length <= 1) {
    return scoredCandidates.map((c) => c.ad);
  }

  const head = scoredCandidates.slice(0, DIVERSITY_POOL_SIZE);
  const tail = scoredCandidates.slice(DIVERSITY_POOL_SIZE);

  const selected: Ad[] = [];
  const brandTotalCount = new Map<string, number>();
  const recentBrands: string[] = [];
  const recentCategories: string[] = [];
  const recentCreativeFormats: string[] = [];
  let prevFormat: string | null = null;

  for (const prevAd of precedingTail.slice(-options.brandWindow)) {
    recentBrands.push(prevAd.brand_id);
    brandTotalCount.set(
      prevAd.brand_id,
      (brandTotalCount.get(prevAd.brand_id) ?? 0) + 1
    );
    const cf = (prevAd.ai_analysis?.creative_format || "").trim().toLowerCase();
    if (cf) {
      recentCreativeFormats.push(cf);
      if (recentCreativeFormats.length > 2) recentCreativeFormats.shift();
    }
    prevFormat = getAdFormatKey(prevAd);
  }

  const remaining = [...head];

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestEffective = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let penalty = 0;

      if (recentBrands.includes(cand.ad.brand_id)) {
        penalty += options.sameBrandPenalty;
      }
      const depth = brandTotalCount.get(cand.ad.brand_id) ?? 0;
      penalty += depth * options.brandDepthPenalty;

      if (cand.category && recentCategories.includes(cand.category)) {
        penalty += options.categoryPenalty;
      }

      if (
        options.creativeFormatPenalty &&
        cand.creativeFormat &&
        recentCreativeFormats.includes(cand.creativeFormat)
      ) {
        penalty += options.creativeFormatPenalty;
      }

      if (prevFormat === "image" && cand.format === "image") {
        penalty += options.consecutiveImagePenalty;
      }

      const effective = cand.baseScore - penalty;
      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    const chosen = remaining.splice(bestIdx, 1)[0];
    selected.push(chosen.ad);

    recentBrands.push(chosen.ad.brand_id);
    if (recentBrands.length > options.brandWindow) {
      recentBrands.shift();
    }
    brandTotalCount.set(
      chosen.ad.brand_id,
      (brandTotalCount.get(chosen.ad.brand_id) ?? 0) + 1
    );

    if (chosen.category) {
      recentCategories.push(chosen.category);
      if (recentCategories.length > 2) {
        recentCategories.shift();
      }
    }
    if (chosen.creativeFormat) {
      recentCreativeFormats.push(chosen.creativeFormat);
      if (recentCreativeFormats.length > 2) {
        recentCreativeFormats.shift();
      }
    }
    prevFormat = chosen.format;
  }

  return [...selected, ...tail.map((t) => t.ad)];
}

export interface BuildReelsFeedParams {
  tab: ReelsTab;
  ads: Ad[];
  brands: Brand[];
  rankIndex: Map<string, AdRankingMeta>;
  profile: ReelsTasteProfile;
  sessionSeed: number;
  sessionSeenIds?: Set<string>;
  now?: Date;
}

export function buildReelsFeed({
  tab,
  ads,
  brands,
  rankIndex,
  profile,
  sessionSeed,
  sessionSeenIds,
  now = new Date(),
}: BuildReelsFeedParams): Ad[] {
  const eligible = ads.filter(isReelEligibleAd);
  const brandById = new Map(brands.map((b) => [b.id, b]));

  if (tab === "for-you") {
    const seasonalFiltered = eligible.filter((ad) =>
      isAdAllowedInReelsTab(ad, "for-you", now)
    );
    const pool = seasonalFiltered.length >= 10 ? seasonalFiltered : eligible;

    const scored: DiversityCandidate[] = pool
      .map((ad) => {
        const brand = brandById.get(ad.brand_id);
        return {
          ad,
          baseScore: scoreForYouAd(
            ad,
            brand,
            rankIndex.get(ad.id),
            profile,
            sessionSeed,
            sessionSeenIds,
            now
          ),
          category: brand?.category?.trim().toLowerCase() || "",
          creativeFormat: (ad.ai_analysis?.creative_format || "").trim().toLowerCase(),
          format: getAdFormatKey(ad),
        };
      })
      .sort((a, b) => b.baseScore - a.baseScore);

    return greedyDiversitySelect(scored, {
      brandWindow: 7,
      sameBrandPenalty: 95,
      brandDepthPenalty: 36,
      categoryPenalty: 18,
      creativeFormatPenalty: 14,
      consecutiveImagePenalty: 14,
    });
  }

  if (tab === "trending") {
    const scored: DiversityCandidate[] = eligible
      .map((ad) => {
        const brand = brandById.get(ad.brand_id);
        return {
          ad,
          baseScore: scoreTrendingAd(
            ad,
            rankIndex.get(ad.id),
            sessionSeenIds,
            now
          ),
          category: brand?.category?.trim().toLowerCase() || "",
          creativeFormat: (ad.ai_analysis?.creative_format || "").trim().toLowerCase(),
          format: getAdFormatKey(ad),
        };
      })
      .sort((a, b) => b.baseScore - a.baseScore);

    return greedyDiversitySelect(scored, {
      brandWindow: 3,
      sameBrandPenalty: 54,
      brandDepthPenalty: 16,
      categoryPenalty: 8,
      consecutiveImagePenalty: 10,
    });
  }

  // tab === "new"
  const scoredNew: DiversityCandidate[] = eligible
    .map((ad) => {
      const brand = brandById.get(ad.brand_id);
      return {
        ad,
        baseScore: getNewSortKey(ad, rankIndex.get(ad.id), now),
        category: brand?.category?.trim().toLowerCase() || "",
        creativeFormat: (ad.ai_analysis?.creative_format || "").trim().toLowerCase(),
        format: getAdFormatKey(ad),
      };
    })
    .sort((a, b) => b.baseScore - a.baseScore);

  return greedyDiversitySelect(scoredNew, {
    brandWindow: 3,
    sameBrandPenalty: 90,
    brandDepthPenalty: 18,
    categoryPenalty: 4,
    consecutiveImagePenalty: 0,
  });
}

export interface RerankUpcomingReelsParams {
  currentFeed: Ad[];
  currentIndex: number;
  tab: ReelsTab;
  brands: Brand[];
  rankIndex: Map<string, AdRankingMeta>;
  profile: ReelsTasteProfile;
  sessionSeed: number;
  sessionSeenIds?: Set<string>;
  now?: Date;
}

export function rerankUpcomingReels({
  currentFeed,
  currentIndex,
  tab,
  brands,
  rankIndex,
  profile,
  sessionSeed,
  sessionSeenIds,
  now = new Date(),
}: RerankUpcomingReelsParams): Ad[] {
  if (tab !== "for-you") return currentFeed;
  const freezeUntil = Math.min(currentFeed.length, currentIndex + 8);
  if (freezeUntil >= currentFeed.length) return currentFeed;

  const frozenPrefix = currentFeed.slice(0, freezeUntil);
  const rawUpcoming = currentFeed.slice(freezeUntil);
  const seasonalUpcoming = rawUpcoming.filter((ad) =>
    isAdAllowedInReelsTab(ad, tab, now)
  );
  const upcoming = seasonalUpcoming.length >= 10 ? seasonalUpcoming : rawUpcoming;
  const rerankWindow = upcoming.slice(0, 300);
  const untouchedTail = upcoming.slice(300);
  const brandById = new Map(brands.map((b) => [b.id, b]));

  const scoredUpcoming: DiversityCandidate[] = rerankWindow
    .map((ad) => {
      const brand = brandById.get(ad.brand_id);
      return {
        ad,
        baseScore: scoreForYouAd(
          ad,
          brand,
          rankIndex.get(ad.id),
          profile,
          sessionSeed,
          sessionSeenIds,
          now
        ),
        category: brand?.category?.trim().toLowerCase() || "",
        creativeFormat: (ad.ai_analysis?.creative_format || "").trim().toLowerCase(),
        format: getAdFormatKey(ad),
      };
    })
    .sort((a, b) => b.baseScore - a.baseScore);

  const rerankedSuffix = greedyDiversitySelect(
    scoredUpcoming,
    {
      brandWindow: 7,
      sameBrandPenalty: 95,
      brandDepthPenalty: 36,
      categoryPenalty: 18,
      creativeFormatPenalty: 14,
      consecutiveImagePenalty: 14,
    },
    frozenPrefix
  );

  return [...frozenPrefix, ...rerankedSuffix, ...untouchedTail];
}
