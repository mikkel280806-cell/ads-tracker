import type { Ad, AdAiAnalysis, AdSeasonalSale } from "./types";

export const SEASONAL_SALE_TAGS: readonly AdSeasonalSale[] = [
  "Black Friday",
  "Cyber Monday",
  "Christmas Sale",
  "New Year Sale",
  "Valentine's Day",
  "Easter Sale",
  "Mother's Day",
  "Father's Day",
  "Spring Sale",
  "Summer Sale",
  "Back to School",
  "Fall / Autumn Sale",
  "Halloween",
  "Singles' Day",
  "Winter Sale",
  "Seasonal Sale",
] as const;

const SEASONAL_BY_LOWER = new Map<string, AdSeasonalSale>(
  SEASONAL_SALE_TAGS.map((tag) => [tag.toLowerCase(), tag])
);

const SEASONAL_PATTERNS: Array<{ tag: AdSeasonalSale; regex: RegExp }> = [
  {
    tag: "Black Friday",
    regex: /\b(black\s*friday|bfcm|black\s*week|black\s*month|black[\s-]?friday|blackiday|bf\s*(sale|deal|offer|promo)|early\s*access\s*black\s*friday|pre[\s-]?black\s*friday)\b/i,
  },
  {
    tag: "Cyber Monday",
    regex: /\b(cyber\s*monday|cyber\s*week|cyber[\s-]?monday)\b/i,
  },
  {
    tag: "Christmas Sale",
    regex: /\b(christmas|xmas|juleudsalg|julesalg|julegave\w*|julekalender|adventskalender|holiday\s*sale|holiday\s*gift\w*|holiday\s*deal\w*|stocking\s*stuffer\w*)\b/i,
  },
  {
    tag: "New Year Sale",
    regex: /\b(new\s*year'?s?\s*(sale|deal\w*|offer\w*|promo|discount)|nytårsudsalg|nytårssalg|january\s*sale|januarudsalg)\b/i,
  },
  {
    tag: "Valentine's Day",
    regex: /\b(valentine'?s?\s*day|valentinsdag|valentine'?s?\s*(sale|gift\w*|deal\w*|offer\w*))\b/i,
  },
  {
    tag: "Easter Sale",
    regex: /\b(easter\s*(sale|deal\w*|offer\w*|promo|bundle)|påskeudsalg|påskesalg|påsketilbud)\b/i,
  },
  {
    tag: "Mother's Day",
    regex: /\b(mother'?s?\s*day|mors\s*dag)\b/i,
  },
  {
    tag: "Father's Day",
    regex: /\b(father'?s?\s*day|fars\s*dag)\b/i,
  },
  {
    tag: "Spring Sale",
    regex: /\b(spring\s*(sale|deal\w*|offer\w*|promo|event|savings)|forårsudsalg|forårssalg|forårstilbud)\b/i,
  },
  {
    tag: "Summer Sale",
    regex: /\b(summer\s*(sale|deal\w*|offer\w*|promo|event|savings)|end\s*of\s*summer\s*sale|sommerudsalg|sommersalg|sommertilbud)\b/i,
  },
  {
    tag: "Back to School",
    regex: /\b(back[\s-]to[\s-]school|skolestart\w*|studiestart\w*)\b/i,
  },
  {
    tag: "Fall / Autumn Sale",
    regex: /\b((fall|autumn)\s*(sale|deal\w*|offer\w*|promo|savings)|efterårsudsalg|efterårssalg|efterårstilbud)\b/i,
  },
  {
    tag: "Halloween",
    regex: /\b(halloween|spooky\s*(sale|deal\w*|offer\w*))\b/i,
  },
  {
    tag: "Singles' Day",
    regex: /\b(singles'?\s*day|11\.11\s*(sale|deal|tilbud))\b/i,
  },
  {
    tag: "Winter Sale",
    regex: /\b(winter\s*(sale|deal\w*|offer\w*|promo|savings)|vinterudsalg|vintersalg|vintertilbud)\b/i,
  },
  {
    tag: "Seasonal Sale",
    regex: /\b(seasonal\s*sale|mid[\s-]season\s*sale|end[\s-]of[\s-]season\s*sale|sæsonudsalg|sæsonsalg)\b/i,
  },
];

export function normalizeSeasonalSale(raw: unknown): AdSeasonalSale | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  if (!clean || clean.toLowerCase() === "none") return null;
  const exact = SEASONAL_BY_LOWER.get(clean.toLowerCase());
  if (exact) return exact;
  return detectSeasonalSaleFromText(clean);
}

export function detectSeasonalSaleFromText(text: string): AdSeasonalSale | null {
  const clean = (text || "").trim();
  if (!clean) return null;
  for (const { tag, regex } of SEASONAL_PATTERNS) {
    if (regex.test(clean)) return tag;
  }
  return null;
}

// Regex-scanning every transcript is expensive and runs several times per ad
// (Shorts feed build, tab filtering, Explore filters/search). Ad objects are
// replaced, never mutated, when they change, so caching per object is safe.
const seasonalCache = new WeakMap<
  object,
  { analysis: unknown; result: AdSeasonalSale | null }
>();

export function detectSeasonalSale(
  ad: Partial<Ad>,
  analysis?: Partial<AdAiAnalysis> | null
): AdSeasonalSale | null {
  if (analysis === undefined || analysis === ad.ai_analysis) {
    const hit = seasonalCache.get(ad);
    // Re-check when ai_analysis was swapped in place (server-side enrichment)
    if (hit && hit.analysis === ad.ai_analysis) return hit.result;
    const result = detectSeasonalSaleUncached(ad, ad.ai_analysis);
    seasonalCache.set(ad, { analysis: ad.ai_analysis, result });
    return result;
  }
  return detectSeasonalSaleUncached(ad, analysis);
}

function detectSeasonalSaleUncached(
  ad: Partial<Ad>,
  analysis?: Partial<AdAiAnalysis> | null
): AdSeasonalSale | null {
  const explicit = normalizeSeasonalSale(
    analysis?.seasonal_sale ?? ad.ai_analysis?.seasonal_sale
  );
  if (explicit) return explicit;

  const effAnalysis = analysis ?? ad.ai_analysis ?? null;
  const combined = [
    ad.headline,
    ad.primary_text,
    ad.extracted_hook,
    ad.ai_transcript,
    ad.landing_page_url,
    ad.landing_page_path,
    ...(Array.isArray(ad.tags) ? ad.tags : []),
    effAnalysis?.scene_description,
    effAnalysis?.semantic_summary,
    effAnalysis?.visual_hook,
    ...(Array.isArray(effAnalysis?.visual_tags) ? effAnalysis.visual_tags : []),
  ]
    .filter(Boolean)
    .join(" ");

  return detectSeasonalSaleFromText(combined);
}

export type SeasonalRelevance = "in_season" | "out_of_season" | "neutral";

function isMonthDayInRange(
  month: number,
  day: number,
  m1: number,
  d1: number,
  m2: number,
  d2: number
): boolean {
  const cur = month * 100 + day;
  const start = m1 * 100 + d1;
  const end = m2 * 100 + d2;
  if (start <= end) {
    return cur >= start && cur <= end;
  }
  // Wrap-around across New Year (e.g. Dec 26 - Jan 20)
  return cur >= start || cur <= end;
}

const SEASONAL_WINDOWS: Record<
  Exclude<AdSeasonalSale, "Seasonal Sale">,
  [number, number, number, number]
> = {
  "Black Friday": [10, 28, 11, 30],
  "Cyber Monday": [11, 20, 12, 3],
  "Singles' Day": [11, 1, 11, 14],
  "Christmas Sale": [11, 15, 12, 26],
  "New Year Sale": [12, 26, 1, 20],
  "Winter Sale": [12, 1, 2, 28],
  "Valentine's Day": [1, 20, 2, 15],
  "Spring Sale": [3, 1, 5, 31],
  "Easter Sale": [3, 10, 4, 25],
  "Mother's Day": [4, 15, 5, 15],
  "Father's Day": [5, 20, 6, 22],
  "Summer Sale": [6, 1, 8, 31],
  "Back to School": [7, 20, 9, 15],
  "Fall / Autumn Sale": [9, 1, 11, 15],
  Halloween: [10, 1, 11, 2],
};

export function getSeasonalRelevance(
  tag: AdSeasonalSale | null,
  now: Date = new Date()
): SeasonalRelevance {
  if (!tag || tag === "Seasonal Sale") return "neutral";
  const window = SEASONAL_WINDOWS[tag];
  if (!window) return "neutral";
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return isMonthDayInRange(month, day, window[0], window[1], window[2], window[3])
    ? "in_season"
    : "out_of_season";
}

export function isOutOfSeasonAd(
  ad: Partial<Ad>,
  now: Date = new Date()
): boolean {
  return getSeasonalRelevance(detectSeasonalSale(ad), now) === "out_of_season";
}
