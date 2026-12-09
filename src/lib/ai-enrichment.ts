import { getSupabaseServerClient } from "@/lib/supabase";
import { SEED_ADS } from "@/lib/seed-data";
import { dedupeAds, getActiveDays } from "@/lib/url-parser";
import type {
  Ad,
  AdAiAnalysis,
  AdAiGeneratedFlag,
  AdAwarenessLevel,
  AdCreativeFormat,
  AdFunnelStage,
} from "@/lib/types";
import {
  detectSeasonalSale,
  normalizeSeasonalSale,
  SEASONAL_SALE_TAGS,
} from "@/lib/seasonal-sales";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export const DEFAULT_GEMINI_ANALYSIS_MODEL = "gemini-3.5-flash-lite";
export const FALLBACK_GEMINI_ANALYSIS_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.1-flash-lite-preview",
] as const;
export const DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-2";
export const GEMINI_EMBEDDING_DIMENSIONS = 768;

export const CREATIVE_FORMATS: AdCreativeFormat[] = [
  "UGC",
  "AI UGC",
  "AI Drama",
  "Cartoon",
  "Pixar / 3D Animation",
  "Claymation",
  "Realistic AI",
  "Founder Ad",
  "Offer Ad",
  "Product Demo",
  "Before & After",
  "Us vs Them",
  "Testimonial",
  "Podcast / Interview",
  "Skit / Comedy",
  "Editorial Static",
  "Listicle",
  "Unboxing",
];

export const FUNNEL_STAGES: AdFunnelStage[] = ["TOF", "MOF", "BOF"];

export const AWARENESS_LEVELS: AdAwarenessLevel[] = [
  "Unaware",
  "Problem Aware",
  "Solution Aware",
  "Product Aware",
  "Most Aware",
];

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_VIDEO_BYTES = 12 * 1024 * 1024; // 12 MB
const MEDIA_FETCH_TIMEOUT_MS = 12_000;
const GEMINI_REQUEST_TIMEOUT_MS = 40_000;

const SYSTEM_INSTRUCTION = `You are a senior DTC Meta Ads creative strategist (Foreplay-style). Visually inspect the creative (video/image) and ad copy, and return ONLY valid JSON matching the schema.
Rules:
- scores (0-100 integer each): rate psychological triggers present in the creative: curiosity, empowerment, achievement, fear, urgency, nurturance.
- creative_format: pick the single BEST matching format from the enum:
  * "UGC": genuine handheld creator speaking/demoing to camera
  * "AI UGC": synthetic/AI avatar or AI voiceover mimicking UGC
  * "AI Drama": AI-generated dramatic / emotional / shocking storytelling scene or relationship drama
  * "Cartoon": 2D illustrated/animated cartoon style
  * "Pixar / 3D Animation": Pixar-style / stylized 3D CGI character or object animation
  * "Claymation": clay / stop-motion sculptural character or object style
  * "Realistic AI": photorealistic AI-generated fantasy/impossible/cinematic video or image (not normal UGC)
  * "Founder Ad": brand founder or CEO speaking directly about why they built it
  * "Offer Ad": promotional sale/discount/bundle/free-gift static or motion ad
  * "Product Demo": studio or clean product showcase / mechanism demo
  * "Before & After": visual transformation comparison
  * "Us vs Them": split-screen or comparison table against alternatives
  * "Testimonial": customer review / social proof quote or mashup
  * "Podcast / Interview": podcast clip or street interview style
  * "Skit / Comedy": scripted comedy / multi-character skit
  * "Editorial Static": magazine/aesthetic poster or infographic static image
  * "Listicle": numbered reasons / checklist format
  * "Unboxing": package opening / first-impression reveal
- visual_style: 2-5 concise lowercase style tags describing visual execution (e.g. "claymation", "stop-motion", "pixar-3d", "2d-cartoon", "ai-drama", "ai-ugc", "realistic-ai", "handheld-selfie", "founder-talking", "green-screen", "split-screen", "offer-banner", "studio-macro", "b-roll-montage", "text-heavy").
- is_ai_generated: "yes" if visuals/characters/voice appear AI-generated (AI avatars, Sora/Veo/Runway scenes, AI cartoon/claymation/Pixar), "no" if real filming/design, "uncertain" if ambiguous.
- funnel_stage: "TOF" (cold audience discovery, entertainment, broad problem/curiosity), "MOF" (education, product mechanism, comparisons, social proof), or "BOF" (direct discount, urgency, bundle offer, retargeting).
- awareness_level (Eugene Schwartz): "Unaware", "Problem Aware", "Solution Aware", "Product Aware", or "Most Aware".
- seasonal_sale: pick the matching seasonal event tag ONLY if the creative/copy clearly promotes a seasonal campaign or holiday sale ("Black Friday", "Cyber Monday", "Christmas Sale", "New Year Sale", "Valentine's Day", "Easter Sale", "Mother's Day", "Father's Day", "Spring Sale", "Summer Sale", "Back to School", "Fall / Autumn Sale", "Halloween", "Singles' Day", "Winter Sale", "Seasonal Sale"), otherwise "none".
- scene_description: 2-3 literal, concrete sentences describing what actually happens visually in the video/image (characters, setting, objects, art style, actions, on-screen text) so a user searching what happens inside the video finds it immediately.
- visual_tags: 6-12 lowercase searchable keywords covering objects, visual style, art style synonyms (e.g. if claymation include "claymation", "clay", "stop motion"; if Pixar include "pixar", "3d animation", "cgi"; if drama include "drama", "storytelling"), actions, setting, and product type.
- content_style: concise 2-4 word creative summary (e.g. "AI Claymation Story", "Founder Story", "UGC Problem-Solution").
- creative_target: 1 crisp sentence describing the target customer and core desire or pain point.
- persona: target demographic age_range (e.g. "25-50"), gender ("Woman", "Man", or "All"), and 1-sentence summary.
- hook_type: concise opening hook pattern (e.g. "Curiosity gap", "Pain-point callout", "Before/after", "Social proof", "Offer anchor", "Pattern interrupt").
- visual_hook: 1 sentence describing the opening visual scroll-stopper.
- semantic_summary: 2-sentence search-optimized summary covering visual style, scene action, product, angle, funnel, and audience (include English terms plus key native terms if non-English).
- key_takeaways: exactly 3 short, actionable performance marketing takeaways.`;

const AI_ANALYSIS_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    scores: {
      type: "OBJECT",
      properties: {
        curiosity: { type: "INTEGER" },
        empowerment: { type: "INTEGER" },
        achievement: { type: "INTEGER" },
        fear: { type: "INTEGER" },
        urgency: { type: "INTEGER" },
        nurturance: { type: "INTEGER" },
      },
      required: [
        "curiosity",
        "empowerment",
        "achievement",
        "fear",
        "urgency",
        "nurturance",
      ],
    },
    creative_format: {
      type: "STRING",
      enum: CREATIVE_FORMATS,
    },
    visual_style: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    is_ai_generated: {
      type: "STRING",
      enum: ["yes", "no", "uncertain"],
    },
    funnel_stage: {
      type: "STRING",
      enum: FUNNEL_STAGES,
    },
    awareness_level: {
      type: "STRING",
      enum: AWARENESS_LEVELS,
    },
    seasonal_sale: {
      type: "STRING",
      enum: ["none", ...SEASONAL_SALE_TAGS],
    },
    scene_description: { type: "STRING" },
    visual_tags: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    content_style: { type: "STRING" },
    creative_target: { type: "STRING" },
    persona: {
      type: "OBJECT",
      properties: {
        age_range: { type: "STRING" },
        gender: { type: "STRING", enum: ["Woman", "Man", "All"] },
        summary: { type: "STRING" },
      },
      required: ["age_range", "gender", "summary"],
    },
    hook_type: { type: "STRING" },
    visual_hook: { type: "STRING" },
    semantic_summary: { type: "STRING" },
    key_takeaways: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
  required: [
    "scores",
    "creative_format",
    "visual_style",
    "is_ai_generated",
    "funnel_stage",
    "awareness_level",
    "scene_description",
    "visual_tags",
    "content_style",
    "creative_target",
    "persona",
    "hook_type",
    "visual_hook",
    "semantic_summary",
    "key_takeaways",
  ],
} as const;

const SEARCH_STOP_WORDS = new Set([
  // Danish
  "med",
  "mod",
  "og",
  "eller",
  "til",
  "for",
  "fra",
  "som",
  "der",
  "det",
  "den",
  "de",
  "en",
  "et",
  "i",
  "på",
  "af",
  "om",
  "ved",
  "er",
  "var",
  "har",
  "kan",
  "vil",
  "skal",
  "vis",
  "mig",
  "find",
  "alle",
  "bedste",
  "gode",
  "annonce",
  "annoncer",
  "reklame",
  "reklamer",
  // English
  "the",
  "and",
  "or",
  "for",
  "with",
  "from",
  "that",
  "this",
  "about",
  "into",
  "over",
  "your",
  "our",
  "their",
  "show",
  "me",
  "find",
  "best",
  "top",
  "good",
  "ads",
  "ad",
  "creative",
  "creatives",
  "video",
  "videos",
  "image",
  "images",
  "static",
  "hook",
  "hooks",
]);

export function getGeminiApiKey(): string | null {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    null
  );
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function getGeminiAnalysisModel(): string {
  return process.env.GEMINI_ANALYSIS_MODEL?.trim() || DEFAULT_GEMINI_ANALYSIS_MODEL;
}

export function getGeminiEmbeddingModel(): string {
  return process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;
}

function clampScore(value: unknown, fallback = 50): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function cleanText(value: unknown, fallback = "", maxLen = 400): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return fallback;
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function normalizeGender(value: unknown): "Woman" | "Man" | "All" {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "woman" || raw === "women" || raw === "female" || raw === "kvinder") {
    return "Woman";
  }
  if (raw === "man" || raw === "men" || raw === "male" || raw === "mænd") {
    return "Man";
  }
  return "All";
}

function normalizeCreativeFormat(value: unknown, fallbackStyle = ""): AdCreativeFormat | string {
  const raw = String(value || "").trim();
  if (raw) {
    const exact = CREATIVE_FORMATS.find((f) => f.toLowerCase() === raw.toLowerCase());
    if (exact) return exact;
  }
  const combined = `${raw} ${fallbackStyle}`.toLowerCase();
  if (combined.includes("clay")) return "Claymation";
  if (combined.includes("pixar") || combined.includes("3d")) return "Pixar / 3D Animation";
  if (combined.includes("cartoon") || combined.includes("2d")) return "Cartoon";
  if (combined.includes("ai drama") || combined.includes("drama")) return "AI Drama";
  if (combined.includes("ai ugc")) return "AI UGC";
  if (combined.includes("realistic ai")) return "Realistic AI";
  if (combined.includes("founder")) return "Founder Ad";
  if (combined.includes("offer") || combined.includes("discount") || combined.includes("sale")) return "Offer Ad";
  if (combined.includes("before")) return "Before & After";
  if (combined.includes("vs")) return "Us vs Them";
  if (combined.includes("ugc")) return "UGC";
  if (combined.includes("testimonial")) return "Testimonial";
  if (combined.includes("podcast") || combined.includes("interview")) return "Podcast / Interview";
  if (combined.includes("skit") || combined.includes("comedy")) return "Skit / Comedy";
  if (combined.includes("unbox")) return "Unboxing";
  if (combined.includes("listicle")) return "Listicle";
  if (combined.includes("static") || combined.includes("editorial")) return "Editorial Static";
  return raw || "Product Demo";
}

function normalizeFunnelStage(value: unknown): AdFunnelStage {
  const raw = String(value || "").trim().toUpperCase();
  if (raw === "BOF" || raw.includes("BOTTOM")) return "BOF";
  if (raw === "MOF" || raw.includes("MIDDLE") || raw.includes("MID")) return "MOF";
  return "TOF";
}

function normalizeAwarenessLevel(value: unknown): AdAwarenessLevel {
  const raw = String(value || "").trim().toLowerCase();
  const exact = AWARENESS_LEVELS.find((lvl) => lvl.toLowerCase() === raw);
  if (exact) return exact;
  if (raw.includes("unaware")) return "Unaware";
  if (raw.includes("problem")) return "Problem Aware";
  if (raw.includes("solution")) return "Solution Aware";
  if (raw.includes("product")) return "Product Aware";
  if (raw.includes("most")) return "Most Aware";
  return "Problem Aware";
}

function normalizeAiFlag(value: unknown): AdAiGeneratedFlag {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "yes" || raw === "true") return "yes";
  if (raw === "no" || raw === "false") return "no";
  return "uncertain";
}

function normalizeKeywordArray(value: unknown, maxItems = 12): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const cleaned = cleanText(item, "", 48).toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function isValidAiAnalysis(value: unknown): value is AdAiAnalysis {
  if (!value || typeof value !== "object") return false;
  const obj = value as Partial<AdAiAnalysis>;
  return Boolean(
    obj.scores &&
      typeof obj.scores.curiosity === "number" &&
      typeof obj.content_style === "string" &&
      obj.content_style.trim().length > 0 &&
      typeof obj.semantic_summary === "string"
  );
}

export function hasRichTaxonomy(value: unknown): value is AdAiAnalysis {
  if (!isValidAiAnalysis(value)) return false;
  return Boolean(
    value.creative_format &&
      value.funnel_stage &&
      value.awareness_level &&
      value.scene_description
  );
}

export function normalizeAiAnalysis(
  raw: Record<string, unknown>,
  model: string,
  analyzedAt = new Date().toISOString(),
  ad?: Partial<Ad>
): AdAiAnalysis {
  const rawScores = (raw.scores && typeof raw.scores === "object"
    ? raw.scores
    : {}) as Record<string, unknown>;
  const rawPersona = (raw.persona && typeof raw.persona === "object"
    ? raw.persona
    : {}) as Record<string, unknown>;
  const rawTakeaways = Array.isArray(raw.key_takeaways) ? raw.key_takeaways : [];

  const takeaways = rawTakeaways
    .map((item) => cleanText(item, "", 200))
    .filter(Boolean)
    .slice(0, 3);

  const contentStyle = cleanText(raw.content_style, "Direct Response", 80);
  const creativeFormat = normalizeCreativeFormat(raw.creative_format, contentStyle);
  const visualStyle = normalizeKeywordArray(raw.visual_style, 6);
  const baseVisualTags = normalizeKeywordArray(raw.visual_tags, 14);
  const visualHook = cleanText(
    raw.visual_hook,
    "Product-focused opening frame designed to clarify the offer quickly.",
    260
  );
  const semanticSummary = cleanText(
    raw.semantic_summary,
    "Performance ad creative focused on product benefits and direct conversion.",
    500
  );
  const sceneDescription = cleanText(
    raw.scene_description,
    `${visualHook} ${semanticSummary}`,
    600
  );

  const explicitSeasonal = normalizeSeasonalSale(raw.seasonal_sale);
  const seasonalSale =
    explicitSeasonal ??
    detectSeasonalSale(ad || {}, {
      scene_description: sceneDescription,
      semantic_summary: semanticSummary,
      visual_hook: visualHook,
      visual_tags: baseVisualTags,
    });
  const visualTags = Array.from(
    new Set(
      seasonalSale
        ? [...baseVisualTags, "seasonal sale", seasonalSale.toLowerCase()]
        : baseVisualTags
    )
  ).slice(0, 16);

  return {
    scores: {
      curiosity: clampScore(rawScores.curiosity),
      empowerment: clampScore(rawScores.empowerment),
      achievement: clampScore(rawScores.achievement),
      fear: clampScore(rawScores.fear),
      urgency: clampScore(rawScores.urgency),
      nurturance: clampScore(rawScores.nurturance),
    },
    content_style: contentStyle,
    creative_format: creativeFormat,
    visual_style: visualStyle,
    is_ai_generated: normalizeAiFlag(raw.is_ai_generated),
    funnel_stage: normalizeFunnelStage(raw.funnel_stage),
    awareness_level: normalizeAwarenessLevel(raw.awareness_level),
    seasonal_sale: seasonalSale,
    scene_description: sceneDescription,
    visual_tags: visualTags,
    creative_target: cleanText(raw.creative_target, "General DTC shoppers", 260),
    persona: {
      age_range: cleanText(rawPersona.age_range, "25-45", 32),
      gender: normalizeGender(rawPersona.gender),
      summary: cleanText(
        rawPersona.summary,
        "Value-driven online shoppers comparing practical solutions.",
        260
      ),
    },
    hook_type: cleanText(raw.hook_type, "Direct benefit", 80),
    visual_hook: visualHook,
    semantic_summary: semanticSummary,
    key_takeaways:
      takeaways.length > 0
        ? takeaways
        : ["Lead with a clear visual benefit within the first 3 seconds."],
    model,
    analyzed_at: analyzedAt,
  };
}

function isLikelyPermanentUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    // Meta CDN links frequently expire with signed query tokens
    if (
      host.includes("fbcdn.net") ||
      host.includes("fbsbx.com") ||
      host.includes("cdninstagram.com")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchMediaInlinePart(
  url: string,
  kind: "image" | "video"
): Promise<{ inlineData: { mimeType: string; data: string } } | null> {
  if (!url || !/^https?:\/\//i.test(url.trim())) return null;
  const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;

  try {
    const res = await fetch(url.trim(), {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(MEDIA_FETCH_TIMEOUT_MS),
      headers: {
        "User-Agent": "FlakeAdIntel/1.0",
      },
    });
    if (!res.ok) return null;

    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > maxBytes) return null;

    const rawMime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const mimeType =
      rawMime &&
      ((kind === "image" && rawMime.startsWith("image/")) ||
        (kind === "video" && rawMime.startsWith("video/")))
        ? rawMime
        : kind === "video"
          ? "video/mp4"
          : "image/jpeg";

    if (kind === "image" && rawMime && !rawMime.startsWith("image/")) {
      return null;
    }
    if (kind === "video" && rawMime && !rawMime.startsWith("video/")) {
      return null;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > maxBytes) return null;

    return {
      inlineData: {
        mimeType,
        data: buf.toString("base64"),
      },
    };
  } catch {
    return null;
  }
}

function buildAnalysisUserPrompt(ad: Ad): string {
  const parts: string[] = [
    `Brand: ${ad.brand_name || "Unknown"}`,
    `Market: ${ad.market || "GLOBAL"}`,
    `Format: ${ad.media_type}${ad.duration_seconds ? ` (${ad.duration_seconds}s)` : ""}`,
  ];

  if (ad.headline?.trim()) {
    parts.push(`Headline: ${ad.headline.trim().slice(0, 220)}`);
  }
  const hook = (ad.ai_hook_verbal || ad.extracted_hook || "").trim();
  if (hook) {
    parts.push(`0-3s Hook: ${hook.slice(0, 260)}`);
  }
  if (ad.primary_text?.trim()) {
    parts.push(`Primary Copy: ${ad.primary_text.trim().slice(0, 1200)}`);
  }
  if (ad.ai_transcript?.trim()) {
    parts.push(`Spoken Transcript: ${ad.ai_transcript.trim().slice(0, 1400)}`);
  }
  if (ad.cta_text?.trim()) {
    parts.push(`CTA: ${ad.cta_text.trim().slice(0, 80)}`);
  }
  if (ad.landing_page_path?.trim() || ad.landing_page_url?.trim()) {
    parts.push(
      `Landing Page: ${(ad.landing_page_path || ad.landing_page_url || "").slice(0, 180)}`
    );
  }
  if (ad.gender_audience || ad.age_min || ad.age_max) {
    parts.push(
      `Meta Audience Hint: gender=${ad.gender_audience || "unknown"}, age=${ad.age_min || "?"}-${ad.age_max || "?"}`
    );
  }
  if (Array.isArray(ad.tags) && ad.tags.length > 0) {
    parts.push(`Tags: ${ad.tags.slice(0, 8).join(", ")}`);
  }

  return parts.join("\n");
}

function getCandidateAnalysisModels(): string[] {
  const primary = getGeminiAnalysisModel();
  const candidates = [primary, DEFAULT_GEMINI_ANALYSIS_MODEL, ...FALLBACK_GEMINI_ANALYSIS_MODELS];
  return Array.from(new Set(candidates.filter(Boolean)));
}

type InlineMediaPart = { inlineData: { mimeType: string; data: string } };
type GeminiContentPart =
  | { text: string }
  | {
      inlineData: { mimeType: string; data: string };
      videoMetadata?: { fps?: number; endOffset?: string };
    };

/**
 * Token-optimized Gemini Flash-Lite creative analysis with rich taxonomy & scene understanding.
 * - Uses `generationConfig.mediaResolution = "MEDIA_RESOLUTION_LOW"`.
 * - Video with permanent URL <= 12 MB -> video sampled at `fps: 0.25, endOffset: "16s"` (~4 frames ≈ ~265 visual tokens)
 *   so Gemini always SEES visual execution (claymation, Pixar, AI drama, UGC, etc.) even when transcript exists.
 * - Also returns any fetched thumbnail part so multimodal embedding reuses it with zero extra network cost.
 */
export async function analyzeAdWithGemini(ad: Ad): Promise<{
  analysis: AdAiAnalysis;
  model: string;
  usedMedia: "video" | "image" | "text_only";
  thumbPart: InlineMediaPart | null;
}> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const contentParts: GeminiContentPart[] = [];
  let usedMedia: "video" | "image" | "text_only" = "text_only";
  let thumbPart: InlineMediaPart | null = null;

  const thumbCandidates = [
    ad.thumbnail_url,
    ad.fallback_image_url,
    ad.media_type === "image" ? ad.media_url : undefined,
    ad.carousel_cards?.[0]?.thumbnail_url,
    ad.carousel_cards?.[0]?.media_type === "image" ? ad.carousel_cards[0].media_url : undefined,
  ].filter((u): u is string => Boolean(u && u.trim()));

  // Prefer sparse 0.25fps visual sampling of first 16s (~4 frames) on permanent video URLs <= 12MB
  if (ad.media_type === "video" && isLikelyPermanentUrl(ad.media_url)) {
    const videoPart = await fetchMediaInlinePart(ad.media_url, "video");
    if (videoPart) {
      contentParts.push({
        inlineData: videoPart.inlineData,
        videoMetadata: { fps: 0.25, endOffset: "16s" },
      });
      usedMedia = "video";
    }
  }

  // Fallback to thumbnail if video wasn't sent (image/carousel, >12MB video, or expired URL)
  if (usedMedia === "text_only") {
    const sortedThumbs = [
      ...thumbCandidates.filter((u) => isLikelyPermanentUrl(u)),
      ...thumbCandidates.filter((u) => !isLikelyPermanentUrl(u)),
    ];
    for (const url of sortedThumbs) {
      const imgPart = await fetchMediaInlinePart(url, "image");
      if (imgPart) {
        contentParts.push(imgPart);
        thumbPart = imgPart;
        usedMedia = "image";
        break;
      }
    }
  }

  contentParts.push({ text: buildAnalysisUserPrompt(ad) });

  const requestBody = {
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }],
    },
    contents: [
      {
        role: "user",
        parts: contentParts,
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: AI_ANALYSIS_RESPONSE_SCHEMA,
      mediaResolution: "MEDIA_RESOLUTION_LOW",
      thinkingConfig: { thinkingLevel: "minimal" },
      temperature: 0.2,
      maxOutputTokens: 768,
    },
  };

  const models = getCandidateAnalysisModels();
  let lastError = "Gemini analysis request failed";

  for (const model of models) {
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS),
    });

    if (
      res.status === 404 ||
      res.status === 429 ||
      res.status === 503 ||
      res.status === 500
    ) {
      const errSnippet = await res.text().catch(() => "");
      lastError = `Gemini API error (${res.status} on ${model}): ${errSnippet.slice(0, 200)}`;
      continue;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `Gemini API error (${res.status} on ${model}): ${errText.slice(0, 300)}`
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim() || "";

    if (!rawText) {
      throw new Error(`Gemini (${model}) returned an empty response`);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error(`Gemini (${model}) returned non-JSON output`);
      }
      parsed = JSON.parse(match[0]) as Record<string, unknown>;
    }

    const analysis = normalizeAiAnalysis(parsed, model, new Date().toISOString(), ad);
    return { analysis, model, usedMedia, thumbPart };
  }

  throw new Error(lastError);
}

function l2Normalize(values: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    sumSq += values[i] * values[i];
  }
  if (sumSq <= 0) return values;
  const norm = Math.sqrt(sumSq);
  return values.map((v) => v / norm);
}

export function formatPgVector(values: number[]): string {
  return `[${values.map((v) => Number(v.toFixed(6))).join(",")}]`;
}

const QUERY_EMBED_CACHE_TTL_MS = 30 * 60 * 1000;
const QUERY_EMBED_CACHE_MAX = 256;
const queryEmbedCache = new Map<string, { vec: number[]; expiresAt: number }>();

function getCachedQueryEmbedding(key: string): number[] | null {
  const hit = queryEmbedCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    queryEmbedCache.delete(key);
    return null;
  }
  // Refresh LRU order
  queryEmbedCache.delete(key);
  queryEmbedCache.set(key, hit);
  return hit.vec;
}

function setCachedQueryEmbedding(key: string, vec: number[]): void {
  if (queryEmbedCache.size >= QUERY_EMBED_CACHE_MAX) {
    const oldestKey = queryEmbedCache.keys().next().value;
    if (oldestKey) queryEmbedCache.delete(oldestKey);
  }
  queryEmbedCache.set(key, {
    vec,
    expiresAt: Date.now() + QUERY_EMBED_CACHE_TTL_MS,
  });
}

export async function embedTextWithGemini(
  text: string,
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"
): Promise<number[]> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const clean = text.replace(/\s+/g, " ").trim().slice(0, 6000);
  if (!clean) {
    throw new Error("Cannot embed empty text");
  }

  const cacheKey = taskType === "RETRIEVAL_QUERY" ? clean.toLowerCase() : "";
  if (cacheKey) {
    const cached = getCachedQueryEmbedding(cacheKey);
    if (cached) return cached;
  }

  const model = getGeminiEmbeddingModel();
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:embedContent`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model: `models/${model}`,
      content: {
        parts: [{ text: clean }],
      },
      taskType,
      outputDimensionality: GEMINI_EMBEDDING_DIMENSIONS,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Gemini Embedding API error (${res.status} on ${model}): ${errText.slice(0, 300)}`
    );
  }

  const data = (await res.json()) as {
    embedding?: { values?: number[] };
  };

  const values = data.embedding?.values;
  if (!Array.isArray(values) || values.length !== GEMINI_EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Expected ${GEMINI_EMBEDDING_DIMENSIONS}-dim embedding, received ${values?.length ?? 0}`
    );
  }

  const normalized = l2Normalize(values);
  if (cacheKey) {
    setCachedQueryEmbedding(cacheKey, normalized);
  }
  return normalized;
}

/**
 * Generates ONE unified 768-dim multimodal embedding combining text + thumbnail pixels
 * via Gemini Embedding 2 (aggregated parts format, without taskType per Gemini Embedding 2 spec).
 * Falls back cleanly to text-only embedding if image embedding rejects.
 */
export async function embedAdMultimodalWithGemini(
  text: string,
  imagePart?: InlineMediaPart | null
): Promise<number[]> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const clean = text.replace(/\s+/g, " ").trim().slice(0, 6000);
  if (!clean) {
    throw new Error("Cannot embed empty text");
  }

  if (!imagePart) {
    return embedTextWithGemini(clean, "RETRIEVAL_DOCUMENT");
  }

  const model = getGeminiEmbeddingModel();
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:embedContent`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model: `models/${model}`,
        content: {
          parts: [
            { text: clean },
            {
              inline_data: {
                mime_type: imagePart.inlineData.mimeType,
                data: imagePart.inlineData.data,
              },
            },
          ],
        },
        outputDimensionality: GEMINI_EMBEDDING_DIMENSIONS,
      }),
      signal: AbortSignal.timeout(18_000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        embedding?: { values?: number[] };
      };
      const values = data.embedding?.values;
      if (Array.isArray(values) && values.length === GEMINI_EMBEDDING_DIMENSIONS) {
        return l2Normalize(values);
      }
    }
  } catch (err) {
    console.warn("Multimodal embed fallback to text-only:", err);
  }

  return embedTextWithGemini(clean, "RETRIEVAL_DOCUMENT");
}

export function buildAdEmbeddingText(
  ad: Partial<Ad>,
  analysis?: AdAiAnalysis | null
): string {
  const effectiveAnalysis = analysis ?? ad.ai_analysis ?? null;
  const hook = (ad.ai_hook_verbal || ad.extracted_hook || "").trim();
  const segments: string[] = [];

  if (effectiveAnalysis) {
    if (effectiveAnalysis.creative_format) {
      segments.push(`Creative Format: ${effectiveAnalysis.creative_format}`);
    }
    if (effectiveAnalysis.visual_style?.length) {
      segments.push(`Visual Style: ${effectiveAnalysis.visual_style.join(", ")}`);
    }
    if (effectiveAnalysis.is_ai_generated) {
      segments.push(`AI Generated: ${effectiveAnalysis.is_ai_generated}`);
    }
    if (effectiveAnalysis.funnel_stage) {
      segments.push(`Funnel Stage: ${effectiveAnalysis.funnel_stage}`);
    }
    if (effectiveAnalysis.awareness_level) {
      segments.push(`Awareness: ${effectiveAnalysis.awareness_level}`);
    }
    if (effectiveAnalysis.seasonal_sale) {
      segments.push(`Seasonal Sale: ${effectiveAnalysis.seasonal_sale}`);
    }
    if (effectiveAnalysis.scene_description) {
      segments.push(`Scene: ${effectiveAnalysis.scene_description}`);
    }
    if (effectiveAnalysis.visual_tags?.length) {
      segments.push(`Visual Tags: ${effectiveAnalysis.visual_tags.join(", ")}`);
    }
    segments.push(`Visual Hook: ${effectiveAnalysis.visual_hook}`);
    segments.push(`Summary: ${effectiveAnalysis.semantic_summary}`);
    segments.push(`Style: ${effectiveAnalysis.content_style}`);
    segments.push(`Target: ${effectiveAnalysis.creative_target}`);
    segments.push(`Hook Type: ${effectiveAnalysis.hook_type}`);
    segments.push(
      `Persona: ${effectiveAnalysis.persona.gender} ${effectiveAnalysis.persona.age_range} — ${effectiveAnalysis.persona.summary}`
    );
  }

  if (ad.brand_name) segments.push(`Brand: ${ad.brand_name}`);
  if (ad.market || ad.media_type) {
    segments.push(`Media: ${ad.media_type || "ad"} (${ad.market || "GLOBAL"})`);
  }
  if (ad.headline?.trim()) segments.push(`Headline: ${ad.headline.trim().slice(0, 200)}`);
  if (hook) segments.push(`Hook: ${hook.slice(0, 260)}`);
  if (ad.primary_text?.trim()) {
    segments.push(`Copy: ${ad.primary_text.trim().slice(0, 750)}`);
  }
  if (ad.ai_transcript?.trim()) {
    segments.push(`Transcript: ${ad.ai_transcript.trim().slice(0, 750)}`);
  }
  if (ad.cta_text?.trim()) segments.push(`CTA: ${ad.cta_text.trim()}`);
  if (ad.landing_page_path?.trim()) {
    segments.push(`LP: ${ad.landing_page_path.trim().slice(0, 120)}`);
  }
  if (Array.isArray(ad.tags) && ad.tags.length > 0) {
    segments.push(`Tags: ${ad.tags.slice(0, 10).join(", ")}`);
  }

  return segments.join("\n").slice(0, 3200);
}

export interface EnrichAdResult {
  ok: boolean;
  configured: boolean;
  analysis?: AdAiAnalysis;
  cached: boolean;
  model?: string;
  embedded?: boolean;
  message?: string;
}

export async function enrichAndPersistAd(
  ad: Ad,
  opts?: { force?: boolean }
): Promise<EnrichAdResult> {
  const force = Boolean(opts?.force);
  const supabase = getSupabaseServerClient();

  // 1. Instant cache check on incoming ad object (skip cache only if missing v2 taxonomy)
  if (!force && hasRichTaxonomy(ad.ai_analysis)) {
    return {
      ok: true,
      configured: isGeminiConfigured(),
      analysis: ad.ai_analysis,
      cached: true,
      model: ad.ai_analysis.model,
    };
  }

  // 2. Check database cache in case caller had a stale client snapshot
  let latestDbPayload: Ad = ad;
  if (supabase && ad.id) {
    const { data: dbRow } = await supabase
      .from("adtrack_ads")
      .select("ai_analysis, payload")
      .eq("id", ad.id)
      .maybeSingle();

    if (dbRow?.payload && typeof dbRow.payload === "object") {
      latestDbPayload = dbRow.payload as Ad;
    }

    const cachedDbAnalysis =
      (hasRichTaxonomy(dbRow?.ai_analysis) ? dbRow.ai_analysis : null) ||
      (hasRichTaxonomy(latestDbPayload.ai_analysis) ? latestDbPayload.ai_analysis : null);

    if (!force && cachedDbAnalysis) {
      return {
        ok: true,
        configured: isGeminiConfigured(),
        analysis: cachedDbAnalysis,
        cached: true,
        model: cachedDbAnalysis.model,
      };
    }
  }

  // 3. Graceful non-500 response when GEMINI_API_KEY is not configured
  if (!isGeminiConfigured()) {
    return {
      ok: false,
      configured: false,
      cached: false,
      message: "Tilføj GEMINI_API_KEY i miljøvariablerne for at køre automatisk AI-analyse.",
    };
  }

  // 4. Run Gemini analysis + multimodal embedding (text + thumbnail pixels)
  const { analysis, model, thumbPart } = await analyzeAdWithGemini(latestDbPayload);

  let embeddingThumb = thumbPart;
  if (!embeddingThumb) {
    const fallbackThumbCandidates = [
      latestDbPayload.thumbnail_url,
      latestDbPayload.fallback_image_url,
      latestDbPayload.media_type === "image" ? latestDbPayload.media_url : undefined,
      latestDbPayload.carousel_cards?.[0]?.thumbnail_url,
    ].filter((u): u is string => Boolean(u && u.trim()));

    for (const url of fallbackThumbCandidates) {
      const part = await fetchMediaInlinePart(url, "image");
      if (part) {
        embeddingThumb = part;
        break;
      }
    }
  }

  let embeddingVector: number[] | null = null;
  try {
    const embedText = buildAdEmbeddingText(latestDbPayload, analysis);
    if (embedText.trim()) {
      embeddingVector = await embedAdMultimodalWithGemini(embedText, embeddingThumb);
    }
  } catch (embedErr) {
    console.warn("Gemini embedding generation skipped:", embedErr);
  }

  // 5. Persist back to Supabase (columns + merged payload + v2 taxonomy columns)
  if (supabase && ad.id) {
    const mergedPayload: Ad = {
      ...latestDbPayload,
      ai_analysis: analysis,
      ai_analyzed_at: analysis.analyzed_at,
      ai_provider: model,
    };

    const updateData: Record<string, unknown> = {
      ai_analysis: analysis,
      ai_analyzed_at: analysis.analyzed_at,
      creative_format: analysis.creative_format || null,
      funnel_stage: analysis.funnel_stage || null,
      awareness_level: analysis.awareness_level || null,
      is_ai_generated: analysis.is_ai_generated || null,
      visual_tags: Array.isArray(analysis.visual_tags) ? analysis.visual_tags : [],
      payload: mergedPayload,
    };
    if (embeddingVector) {
      updateData.embedding = formatPgVector(embeddingVector);
    }

    const { error: updateError } = await supabase
      .from("adtrack_ads")
      .update(updateData)
      .eq("id", ad.id);

    if (updateError) {
      console.warn("Failed to persist AI analysis to Supabase:", updateError.message);
    }
  }

  return {
    ok: true,
    configured: true,
    analysis,
    cached: false,
    model,
    embedded: Boolean(embeddingVector),
  };
}

export interface HybridAiSearchParams {
  query: string;
  brandId?: string | null;
  brandQuery?: string | null;
  market?: string | null;
  mediaType?: string | null;
  creativeFormat?: string | null;
  funnelStage?: string | null;
  awarenessLevel?: string | null;
  minActiveDays?: number | null;
  limit?: number;
  offset?: number;
}

export interface HybridAiSearchItem {
  ad: Ad;
  similarity?: number | null;
  rrfScore: number;
  matchSource: "hybrid" | "vector" | "fts";
}

interface QueryTaxonomyHints {
  creativeFormat?: string;
  funnelStage?: AdFunnelStage;
  awarenessLevel?: AdAwarenessLevel;
  visualTagHints: string[];
}

function detectQueryTaxonomyHints(query: string): QueryTaxonomyHints {
  const q = query.toLowerCase();
  const hints: QueryTaxonomyHints = { visualTagHints: [] };

  // Creative format & visual style intent
  if (/\b(claymation|clay|stop[\s-]?motion|ler)\b/.test(q)) {
    hints.creativeFormat = "Claymation";
    hints.visualTagHints.push("claymation", "stop-motion", "clay");
  } else if (/\b(pixar|3d[\s-]?animation|cgi)\b/.test(q)) {
    hints.creativeFormat = "Pixar / 3D Animation";
    hints.visualTagHints.push("pixar", "pixar-3d", "3d animation", "cgi");
  } else if (/\b(cartoon|tegnefilm|2d[\s-]?animat)\b/.test(q)) {
    hints.creativeFormat = "Cartoon";
    hints.visualTagHints.push("cartoon", "2d-cartoon");
  } else if (/\b(ai[\s-]?drama|drama)\b/.test(q)) {
    hints.creativeFormat = "AI Drama";
    hints.visualTagHints.push("ai-drama", "drama");
  } else if (/\b(ai[\s-]?ugc)\b/.test(q)) {
    hints.creativeFormat = "AI UGC";
    hints.visualTagHints.push("ai-ugc");
  } else if (/\b(realistic[\s-]?ai|ai[\s-]?video)\b/.test(q)) {
    hints.creativeFormat = "Realistic AI";
    hints.visualTagHints.push("realistic-ai", "ai-generated");
  } else if (/\b(founder|ceo|stifter)\b/.test(q)) {
    hints.creativeFormat = "Founder Ad";
    hints.visualTagHints.push("founder-talking", "founder");
  } else if (/\b(offer|rabat|tilbud|discount|bundle)\b/.test(q)) {
    hints.creativeFormat = "Offer Ad";
    hints.visualTagHints.push("offer", "offer-banner");
  } else if (/\b(before\s*&?\s*after|before[\s-]?after|før og efter)\b/.test(q)) {
    hints.creativeFormat = "Before & After";
    hints.visualTagHints.push("before-after");
  } else if (/\b(us\s*vs\s*them|comparison)\b/.test(q)) {
    hints.creativeFormat = "Us vs Them";
    hints.visualTagHints.push("split-screen", "comparison");
  } else if (/\b(ugc)\b/.test(q)) {
    hints.creativeFormat = "UGC";
    hints.visualTagHints.push("ugc", "handheld-selfie");
  } else if (/\b(unboxing)\b/.test(q)) {
    hints.creativeFormat = "Unboxing";
    hints.visualTagHints.push("unboxing");
  } else if (/\b(podcast)\b/.test(q)) {
    hints.creativeFormat = "Podcast / Interview";
    hints.visualTagHints.push("podcast");
  }

  // Funnel stage intent
  if (/\b(tof|top\s*of\s*funnel|top\s*funnel)\b/.test(q)) {
    hints.funnelStage = "TOF";
  } else if (/\b(mof|mid(dle)?\s*of\s*funnel|middle\s*funnel|mid\s*funnel)\b/.test(q)) {
    hints.funnelStage = "MOF";
  } else if (/\b(bof|bottom\s*of\s*funnel|bottom\s*funnel|retargeting)\b/.test(q)) {
    hints.funnelStage = "BOF";
  }

  // Awareness level intent
  if (/\b(problem\s*aware)\b/.test(q)) {
    hints.awarenessLevel = "Problem Aware";
  } else if (/\b(solution\s*aware)\b/.test(q)) {
    hints.awarenessLevel = "Solution Aware";
  } else if (/\b(product\s*aware)\b/.test(q)) {
    hints.awarenessLevel = "Product Aware";
  } else if (/\b(most\s*aware)\b/.test(q)) {
    hints.awarenessLevel = "Most Aware";
  } else if (/\b(unaware)\b/.test(q)) {
    hints.awarenessLevel = "Unaware";
  }

  for (const kw of extractSearchKeywords(query)) {
    if (!hints.visualTagHints.includes(kw)) {
      hints.visualTagHints.push(kw);
    }
  }

  return hints;
}

export interface HybridAiSearchResult {
  ok: boolean;
  mode: "hybrid_vector" | "fts_fallback";
  totalMatched: number;
  ads: Ad[];
  items: HybridAiSearchItem[];
  configured: boolean;
  embeddedCount: number;
  query: string;
}

interface SemanticRpcRow {
  id: string;
  ai_analysis: AdAiAnalysis | null;
  ai_analyzed_at: string | null;
  payload: Ad;
  similarity: number | string;
  total_count: number | string;
}

interface FtsRpcRow {
  id: string;
  payload: Ad;
  total_count: number | string;
}

function extractSearchKeywords(query: string): string[] {
  const matches = query
    .toLowerCase()
    .match(/[a-z0-9æøåäöüéèêëàáâîïôùúûç]+/g);
  if (!matches) return [];

  const unique: string[] = [];
  for (const token of matches) {
    if (token.length < 2) continue;
    if (SEARCH_STOP_WORDS.has(token)) continue;
    if (!unique.includes(token)) unique.push(token);
  }
  return unique.slice(0, 8);
}

function hydrateAdFromRow(payload: Ad, aiAnalysis?: AdAiAnalysis | null, aiAnalyzedAt?: string | null): Ad {
  if (!aiAnalysis) return payload;
  return {
    ...payload,
    ai_analysis: payload.ai_analysis || aiAnalysis,
    ai_analyzed_at: payload.ai_analyzed_at || aiAnalyzedAt || aiAnalysis.analyzed_at,
  };
}

function searchSeedFallback(params: HybridAiSearchParams, limit: number, offset: number): HybridAiSearchResult {
  const keywords = extractSearchKeywords(params.query);
  const rawLower = params.query.trim().toLowerCase();

  let pool = dedupeAds(SEED_ADS);
  if (params.brandId) {
    pool = pool.filter((a) => a.brand_id === params.brandId);
  }
  if (params.market && params.market !== "ALL" && params.market !== "GLOBAL") {
    if (params.market === "DK") pool = pool.filter((a) => a.market === "DK");
    else if (params.market === "US") pool = pool.filter((a) => a.market !== "DK");
    else pool = pool.filter((a) => a.market === params.market);
  }
  if (params.mediaType && params.mediaType !== "all") {
    pool = pool.filter((a) => a.media_type === params.mediaType);
  }
  if (typeof params.minActiveDays === "number" && params.minActiveDays > 0) {
    pool = pool.filter((a) => getActiveDays(a.started_running_at) >= params.minActiveDays!);
  }

  const scored = pool
    .map((ad) => {
      const hay = [
        ad.brand_name,
        ad.headline,
        ad.primary_text,
        ad.extracted_hook,
        ad.ai_hook_verbal,
        ad.ai_transcript,
        ad.ai_analysis?.content_style,
        ad.ai_analysis?.creative_target,
        ad.ai_analysis?.semantic_summary,
        ...(ad.tags || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let score = 0;
      if (rawLower && hay.includes(rawLower)) score += 3;
      for (const kw of keywords) {
        if (hay.includes(kw)) score += 1;
      }
      return { ad, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const slice = scored.slice(offset, offset + limit);
  const items: HybridAiSearchItem[] = slice.map((entry, idx) => ({
    ad: entry.ad,
    similarity: null,
    rrfScore: 1 / (60 + offset + idx + 1),
    matchSource: "fts",
  }));

  return {
    ok: true,
    mode: "fts_fallback",
    totalMatched: scored.length,
    ads: items.map((i) => i.ad),
    items,
    configured: isGeminiConfigured(),
    embeddedCount: 0,
    query: params.query.trim(),
  };
}

export async function hybridAiSearchAds(
  params: HybridAiSearchParams
): Promise<HybridAiSearchResult> {
  const query = (params.query || "").trim();
  const limit = Math.min(50, Math.max(1, params.limit ?? 24));
  const offset = Math.max(0, params.offset ?? 0);
  const configured = isGeminiConfigured();

  if (!query) {
    return {
      ok: true,
      mode: "fts_fallback",
      totalMatched: 0,
      ads: [],
      items: [],
      configured,
      embeddedCount: 0,
      query: "",
    };
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return searchSeedFallback(params, limit, offset);
  }

  const marketParam =
    params.market && params.market !== "ALL" && params.market !== "GLOBAL"
      ? params.market
      : null;
  const mediaParam =
    params.mediaType && params.mediaType !== "all" ? params.mediaType : null;
  const creativeFormatParam =
    params.creativeFormat && params.creativeFormat !== "all"
      ? params.creativeFormat.trim()
      : null;
  const funnelStageParam =
    params.funnelStage && params.funnelStage !== "ALL"
      ? params.funnelStage.trim().toUpperCase()
      : null;
  const awarenessLevelParam =
    params.awarenessLevel && params.awarenessLevel !== "all"
      ? params.awarenessLevel.trim()
      : null;
  const brandIdParam = params.brandId?.trim() || null;
  const brandQueryParam = !brandIdParam && params.brandQuery?.trim() ? params.brandQuery.trim() : null;
  const minDaysParam =
    typeof params.minActiveDays === "number" && params.minActiveDays > 0
      ? params.minActiveDays
      : null;

  const hints = detectQueryTaxonomyHints(query);

  // Check how many ads currently have vector embeddings (uses partial index / fast head count)
  const { count: rawEmbeddedCount } = await supabase
    .from("adtrack_ads")
    .select("id", { count: "exact", head: true })
    .not("embedding", "is", null);
  const embeddedCount = rawEmbeddedCount ?? 0;

  const fetchWindow = Math.min(60, Math.max(limit + offset, 36));
  const ftsLimit = Math.min(36, fetchWindow);

  const runTaxonomyBoostSearch = async (): Promise<
    Array<{ id: string; ai_analysis: AdAiAnalysis | null; ai_analyzed_at: string | null; payload: Ad }>
  > => {
    const orFilters: string[] = [];
    if (hints.creativeFormat) {
      orFilters.push(`creative_format.ilike.${hints.creativeFormat}`);
    }
    if (hints.funnelStage) {
      orFilters.push(`funnel_stage.eq.${hints.funnelStage}`);
    }
    if (hints.awarenessLevel) {
      orFilters.push(`awareness_level.ilike.${hints.awarenessLevel}`);
    }
    if (hints.visualTagHints.length > 0) {
      orFilters.push(`visual_tags.ov.{${hints.visualTagHints.slice(0, 5).join(",")}}`);
    }
    if (orFilters.length === 0) return [];

    let qBuilder = supabase
      .from("adtrack_ads")
      .select("id, ai_analysis, ai_analyzed_at, payload")
      .eq("is_custom_media", false)
      .or(orFilters.join(","));

    if (brandIdParam) qBuilder = qBuilder.eq("brand_id", brandIdParam);
    if (marketParam === "DK") qBuilder = qBuilder.eq("market", "DK");
    else if (marketParam === "US") qBuilder = qBuilder.neq("market", "DK");
    if (mediaParam && mediaParam !== "carousel") {
      qBuilder = qBuilder.eq("media_type", mediaParam);
    }
    if (creativeFormatParam) {
      qBuilder = qBuilder.ilike("creative_format", creativeFormatParam);
    }
    if (funnelStageParam) {
      qBuilder = qBuilder.eq("funnel_stage", funnelStageParam);
    }
    if (awarenessLevelParam) {
      qBuilder = qBuilder.ilike("awareness_level", awarenessLevelParam);
    }

    const { data, error } = await qBuilder
      .order("duplicated_count", { ascending: false, nullsFirst: false })
      .limit(fetchWindow);

    if (error || !Array.isArray(data)) return [];
    return data as Array<{
      id: string;
      ai_analysis: AdAiAnalysis | null;
      ai_analyzed_at: string | null;
      payload: Ad;
    }>;
  };

  const runFtsSearch = async (): Promise<{ rows: FtsRpcRow[]; total: number }> => {
    const baseRpc = {
      p_brand_id: brandIdParam,
      p_brand_query: brandQueryParam,
      p_market: marketParam,
      p_media_type: mediaParam,
      p_scaled_only: false,
      p_has_transcript: false,
      p_dedicated_lp_only: false,
      p_folder_id: null,
      p_min_active_days: minDaysParam,
      p_min_reach: null,
      p_platform: null,
      p_country: null,
      p_gender: null,
      p_age_bucket: null,
      p_sort_by: "top",
      p_limit: ftsLimit,
      p_offset: 0,
    };

    const exactRes = await supabase.rpc("mcp_search_ads", {
      ...baseRpc,
      p_query: query,
    });

    const exactRows = (!exactRes.error && Array.isArray(exactRes.data)
      ? (exactRes.data as FtsRpcRow[])
      : []);
    let total = exactRows.length > 0 ? Number(exactRows[0].total_count) || exactRows.length : 0;

    // For natural-language queries, expand to OR-joined content keywords if strict AND returned few matches
    const keywords = extractSearchKeywords(query);
    if (exactRows.length < Math.min(limit, 8) && keywords.length >= 2) {
      const orQuery = keywords.join(" OR ");
      const expandedRes = await supabase.rpc("mcp_search_ads", {
        ...baseRpc,
        p_query: orQuery,
      });

      if (!expandedRes.error && Array.isArray(expandedRes.data)) {
        const expandedRows = expandedRes.data as FtsRpcRow[];
        const seen = new Set(exactRows.map((r) => r.id));
        const merged = [...exactRows];
        for (const r of expandedRows) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        const expandedTotal =
          expandedRows.length > 0
            ? Number(expandedRows[0].total_count) || expandedRows.length
            : 0;
        total = Math.max(total, expandedTotal, merged.length);
        return { rows: merged, total };
      }
    }

    return { rows: exactRows, total };
  };

  const runVectorSearch = async (): Promise<{ rows: SemanticRpcRow[]; total: number }> => {
    if (!configured || embeddedCount <= 0) {
      return { rows: [], total: 0 };
    }
    try {
      const queryEmbedding = await embedTextWithGemini(query, "RETRIEVAL_QUERY");
      const vecRes = await supabase.rpc("mcp_semantic_search_ads", {
        p_query_embedding: formatPgVector(queryEmbedding),
        p_brand_id: brandIdParam,
        p_market: marketParam,
        p_media_type: mediaParam,
        p_min_active_days: minDaysParam,
        p_limit: fetchWindow,
        p_offset: 0,
        p_creative_format: creativeFormatParam,
        p_funnel_stage: funnelStageParam,
        p_awareness_level: awarenessLevelParam,
      });

      if (vecRes.error || !Array.isArray(vecRes.data)) {
        return { rows: [], total: 0 };
      }
      const rows = (vecRes.data as SemanticRpcRow[]).filter(
        (r) => Number(r.similarity) >= 0.22
      );
      const total = rows.length > 0 ? Number(rows[0].total_count) || rows.length : 0;
      return { rows, total };
    } catch (err) {
      console.warn("Vector search fallback to FTS:", err);
      return { rows: [], total: 0 };
    }
  };

  const [vectorResult, ftsResult, taxonomyRows] = await Promise.all([
    runVectorSearch(),
    runFtsSearch(),
    runTaxonomyBoostSearch(),
  ]);

  const hasVectorHits = vectorResult.rows.length > 0;
  const mode: "hybrid_vector" | "fts_fallback" = hasVectorHits
    ? "hybrid_vector"
    : "fts_fallback";

  // Reciprocal Rank Fusion (RRF) combining vector + structured taxonomy + FTS ranks
  const RRF_K = 60;
  const fused = new Map<
    string,
    {
      ad: Ad;
      similarity: number | null;
      rrfScore: number;
      fromVector: boolean;
      fromFts: boolean;
    }
  >();

  vectorResult.rows.forEach((row, idx) => {
    const sim = Number(row.similarity) || 0;
    const hydrated = hydrateAdFromRow(row.payload, row.ai_analysis, row.ai_analyzed_at);
    const matchesTaxonomyHint = Boolean(
      (hints.creativeFormat && hydrated.ai_analysis?.creative_format === hints.creativeFormat) ||
        (hints.funnelStage && hydrated.ai_analysis?.funnel_stage === hints.funnelStage) ||
        (hints.awarenessLevel && hydrated.ai_analysis?.awareness_level === hints.awarenessLevel)
    );
    const score =
      1.15 / (RRF_K + idx + 1) +
      (sim >= 0.65 ? (sim - 0.65) * 0.02 : 0) +
      (matchesTaxonomyHint ? 0.015 : 0);
    fused.set(row.id, {
      ad: hydrated,
      similarity: sim,
      rrfScore: score,
      fromVector: true,
      fromFts: false,
    });
  });

  taxonomyRows.forEach((row, idx) => {
    const hydrated = hydrateAdFromRow(row.payload, row.ai_analysis, row.ai_analyzed_at);
    const boostScore = 1.25 / (RRF_K + idx + 1);
    const existing = fused.get(row.id);
    if (existing) {
      existing.rrfScore += boostScore;
      existing.fromFts = true;
    } else {
      fused.set(row.id, {
        ad: hydrated,
        similarity: null,
        rrfScore: boostScore,
        fromVector: false,
        fromFts: true,
      });
    }
  });

  ftsResult.rows.forEach((row, idx) => {
    const hydrated = row.payload;
    if (
      (creativeFormatParam &&
        (hydrated.ai_analysis?.creative_format || "").toLowerCase() !==
          creativeFormatParam.toLowerCase()) ||
      (funnelStageParam &&
        (hydrated.ai_analysis?.funnel_stage || "").toUpperCase() !==
          funnelStageParam) ||
      (awarenessLevelParam &&
        (hydrated.ai_analysis?.awareness_level || "").toLowerCase() !==
          awarenessLevelParam.toLowerCase())
    ) {
      return;
    }
    const ftsScore = 1.0 / (RRF_K + idx + 1);
    const existing = fused.get(row.id);
    if (existing) {
      existing.rrfScore += ftsScore;
      existing.fromFts = true;
    } else {
      fused.set(row.id, {
        ad: hydrated,
        similarity: null,
        rrfScore: ftsScore,
        fromVector: false,
        fromFts: true,
      });
    }
  });

  const sorted = Array.from(fused.values()).sort((a, b) => b.rrfScore - a.rrfScore);
  const sliced = sorted.slice(offset, offset + limit);

  const items: HybridAiSearchItem[] = sliced.map((entry) => ({
    ad: entry.ad,
    similarity: entry.similarity,
    rrfScore: Number(entry.rrfScore.toFixed(6)),
    matchSource:
      entry.fromVector && entry.fromFts
        ? "hybrid"
        : entry.fromVector
          ? "vector"
          : "fts",
  }));

  const totalMatched = hasVectorHits
    ? Math.max(sorted.length, ftsResult.total)
    : Math.max(ftsResult.total, sorted.length);

  return {
    ok: true,
    mode,
    totalMatched,
    ads: items.map((i) => i.ad),
    items,
    configured,
    embeddedCount,
    query,
  };
}
