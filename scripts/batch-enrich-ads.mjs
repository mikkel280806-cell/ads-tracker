#!/usr/bin/env node
/**
 * Flake Budget-Friendly Batch AI Enrichment & Multimodal pgvector Embedding Script (v2)
 *
 * Uses:
 *   - Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`) + `MEDIA_RESOLUTION_LOW`
 *   - 2x2 ffmpeg storyboard frame grid for videos (~258 visual tokens instead of ~8,000+)
 *   - Gemini Embedding 2 (`gemini-embedding-2`) unified 768-dim text+vision vectors
 *
 * Usage:
 *   # Preview count & exact USD/DKK cost estimate (no API calls):
 *   node scripts/batch-enrich-ads.mjs --limit=50 --dry-run
 *   node scripts/batch-enrich-ads.mjs --limit=all --dry-run
 *
 *   # Direct concurrent mode (fast for batches):
 *   node scripts/batch-enrich-ads.mjs --mode=direct --limit=50 --only-unanalyzed --concurrency=5
 *   node scripts/batch-enrich-ads.mjs --mode=direct --limit=all --re-enrich-v1 --concurrency=8
 *
 *   # Gemini Batch API mode (50% cost discount):
 *   node scripts/batch-enrich-ads.mjs --mode=batch --limit=all --only-unanalyzed
 *   node scripts/batch-enrich-ads.mjs --mode=batch --poll=batches/<job_id>
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";

const execFileAsync = promisify(execFile);

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_ANALYSIS_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_ANALYSIS_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.1-flash-lite-preview",
];
const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-2";
const EMBEDDING_DIM = 768;
const USD_TO_DKK = 6.9;

const CREATIVE_FORMATS = [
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

const FUNNEL_STAGES = ["TOF", "MOF", "BOF"];

const AWARENESS_LEVELS = [
  "Unaware",
  "Problem Aware",
  "Solution Aware",
  "Product Aware",
  "Most Aware",
];

const SEASONAL_SALE_TAGS = [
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
];

// Verified Gemini 3.5 Flash-Lite + Gemini Embedding 2 pricing (USD per 1M tokens)
const PRICING = {
  directInputPer1M: 0.3,
  directOutputPer1M: 2.5,
  batchInputPer1M: 0.15, // 50% off
  batchOutputPer1M: 1.25, // 50% off
  embedTextPer1M: 0.2,
  embedImagePerImageUsd: 0.00012,
  avgAnalysisInputTokens: 700, // 2x2 storyboard/thumbnail (MEDIA_RESOLUTION_LOW ~258 tok) + prompt/copy/transcript
  avgAnalysisOutputTokens: 380,
  avgEmbedTextTokens: 400,
};

const SYSTEM_INSTRUCTION = `You are a senior DTC Meta Ads creative strategist (Foreplay-style). Visually inspect the creative (video storyboard frames or image) and ad copy, and return ONLY valid JSON matching the schema.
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
- seasonal_sale: pick a matching seasonal sale tag ONLY if the creative/copy clearly promotes a holiday/seasonal campaign ("Black Friday", "Cyber Monday", "Christmas Sale", "New Year Sale", "Valentine's Day", "Easter Sale", "Mother's Day", "Father's Day", "Spring Sale", "Summer Sale", "Back to School", "Fall / Autumn Sale", "Halloween", "Singles' Day", "Winter Sale", "Seasonal Sale"), otherwise "none".
- scene_description: 2-3 literal, concrete sentences describing what actually happens visually in the video/image (characters, setting, objects, art style, actions, on-screen text) so a user searching what happens inside the video finds it immediately.
- visual_tags: 6-12 lowercase searchable keywords covering objects, visual style, art style synonyms (e.g. if claymation include "claymation", "clay", "stop motion"; if Pixar include "pixar", "3d animation", "cgi"; if drama include "drama", "storytelling"), actions, setting, and product type.
- content_style: concise 2-4 word creative summary (e.g. "AI Claymation Story", "Founder Story", "UGC Problem-Solution").
- creative_target: 1 crisp sentence describing the target customer and core desire or pain point.
- persona: target demographic age_range (e.g. "25-50"), gender ("Woman", "Man", or "All"), and 1-sentence summary.
- hook_type: concise opening hook pattern (e.g. "Curiosity gap", "Pain-point callout", "Before/after", "Social proof", "Offer anchor", "Pattern interrupt").
- visual_hook: 1 sentence describing the opening visual scroll-stopper.
- semantic_summary: 2-sentence search-optimized summary covering visual style, scene action, product, angle, funnel, and audience (include English terms plus key native terms if non-English).
- key_takeaways: exactly 3 short, actionable performance marketing takeaways.`;

const RESPONSE_SCHEMA = {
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
};

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function parseArgs(argv) {
  const opts = {
    mode: "direct",
    limit: 50,
    brand: null,
    onlyUnanalyzed: false,
    reEnrichV1: false,
    force: false,
    embedOnly: false,
    concurrency: 5,
    dryRun: false,
    poll: null,
    pollAll: false,
    out: null,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--only-unanalyzed") opts.onlyUnanalyzed = true;
    else if (arg === "--re-enrich-v1") opts.reEnrichV1 = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--embed-only") opts.embedOnly = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--poll-all") opts.pollAll = true;
    else if (arg.startsWith("--mode=")) opts.mode = arg.slice("--mode=".length).toLowerCase();
    else if (arg.startsWith("--limit=")) {
      const raw = arg.slice("--limit=".length).toLowerCase();
      opts.limit = raw === "all" ? 100_000 : Math.max(1, Number(raw) || 50);
    } else if (arg.startsWith("--brand=")) opts.brand = arg.slice("--brand=".length).trim();
    else if (arg.startsWith("--concurrency=")) {
      opts.concurrency = Math.min(24, Math.max(1, Number(arg.slice("--concurrency=".length)) || 5));
    } else if (arg.startsWith("--poll=")) opts.poll = arg.slice("--poll=".length).trim();
    else if (arg.startsWith("--out=")) opts.out = arg.slice("--out=".length).trim();
  }

  if (!opts.force && !opts.reEnrichV1) {
    opts.onlyUnanalyzed = true;
  }

  return opts;
}

function printCostEstimate(count, opts) {
  const embedTextUsd =
    (count * PRICING.avgEmbedTextTokens * PRICING.embedTextPer1M) / 1_000_000;
  const embedImageUsd = count * PRICING.embedImagePerImageUsd;
  const embedUsd = embedTextUsd + embedImageUsd;
  let analysisUsd = 0;

  if (!opts.embedOnly) {
    const inRate = opts.mode === "batch" ? PRICING.batchInputPer1M : PRICING.directInputPer1M;
    const outRate = opts.mode === "batch" ? PRICING.batchOutputPer1M : PRICING.directOutputPer1M;
    analysisUsd =
      (count * PRICING.avgAnalysisInputTokens * inRate) / 1_000_000 +
      (count * PRICING.avgAnalysisOutputTokens * outRate) / 1_000_000;
  }

  const totalUsd = analysisUsd + embedUsd;
  const totalDkk = totalUsd * USD_TO_DKK;

  console.log("\n=== Estimated Cost (v2 Multimodal + 2x2 Storyboard) ===");
  console.log(`Ads queued:          ${count}`);
  console.log(
    `Mode:                ${opts.mode}${opts.embedOnly ? " (embed-only)" : ""}${opts.reEnrichV1 ? " (re-enrich-v1)" : ""}`
  );
  if (!opts.embedOnly) {
    console.log(
      `AI Analysis:         $${analysisUsd.toFixed(4)} USD (${(analysisUsd * USD_TO_DKK).toFixed(2)} DKK)${opts.mode === "batch" ? " [50% Batch discount]" : ""}`
    );
  }
  console.log(
    `Multimodal Embeds:   $${embedUsd.toFixed(4)} USD (${(embedUsd * USD_TO_DKK).toFixed(2)} DKK) [gemini-embedding-2]`
  );
  console.log(`Total Est.:          $${totalUsd.toFixed(4)} USD (~${totalDkk.toFixed(2)} DKK)`);
  console.log("====================================================\n");
}

function clampScore(v, fallback = 50) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
}

function cleanText(v, fallback = "", maxLen = 400) {
  if (typeof v !== "string") return fallback;
  const s = v.replace(/\s+/g, " ").trim();
  if (!s) return fallback;
  return s.length <= maxLen ? s : `${s.slice(0, maxLen - 1).trimEnd()}…`;
}

function normalizeGender(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "woman" || s === "women" || s === "female" || s === "kvinder") return "Woman";
  if (s === "man" || s === "men" || s === "male" || s === "mænd") return "Man";
  return "All";
}

function normalizeCreativeFormat(value, fallbackStyle = "") {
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
  if (combined.includes("offer") || combined.includes("discount") || combined.includes("sale")) {
    return "Offer Ad";
  }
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

function normalizeFunnelStage(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (raw === "BOF" || raw.includes("BOTTOM")) return "BOF";
  if (raw === "MOF" || raw.includes("MIDDLE") || raw.includes("MID")) return "MOF";
  return "TOF";
}

function normalizeAwarenessLevel(value) {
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

function normalizeAiFlag(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "yes" || raw === "true") return "yes";
  if (raw === "no" || raw === "false") return "no";
  return "uncertain";
}

function normalizeKeywordArray(value, maxItems = 12) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const cleaned = cleanText(item, "", 48).toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeSeasonalSale(raw) {
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  if (!clean || clean.toLowerCase() === "none") return null;
  return SEASONAL_SALE_TAGS.find((t) => t.toLowerCase() === clean.toLowerCase()) || null;
}

function normalizeAiAnalysis(raw, model, analyzedAt = new Date().toISOString()) {
  const scores = raw?.scores && typeof raw.scores === "object" ? raw.scores : {};
  const persona = raw?.persona && typeof raw.persona === "object" ? raw.persona : {};
  const takeaways = Array.isArray(raw?.key_takeaways)
    ? raw.key_takeaways.map((t) => cleanText(t, "", 200)).filter(Boolean).slice(0, 3)
    : [];

  const contentStyle = cleanText(raw?.content_style, "Direct Response", 80);
  const creativeFormat = normalizeCreativeFormat(raw?.creative_format, contentStyle);
  const visualStyle = normalizeKeywordArray(raw?.visual_style, 6);
  const baseTags = normalizeKeywordArray(raw?.visual_tags, 14);
  const seasonalSale = normalizeSeasonalSale(raw?.seasonal_sale);
  const visualTags = Array.from(
    new Set(
      seasonalSale
        ? [...baseTags, "seasonal sale", seasonalSale.toLowerCase()]
        : baseTags
    )
  ).slice(0, 16);
  const visualHook = cleanText(
    raw?.visual_hook,
    "Product-focused opening frame clarifying the core offer.",
    260
  );
  const semanticSummary = cleanText(
    raw?.semantic_summary,
    "Performance ad creative focused on product benefits and direct conversion.",
    500
  );
  const sceneDescription = cleanText(
    raw?.scene_description,
    `${visualHook} ${semanticSummary}`,
    600
  );

  return {
    scores: {
      curiosity: clampScore(scores.curiosity),
      empowerment: clampScore(scores.empowerment),
      achievement: clampScore(scores.achievement),
      fear: clampScore(scores.fear),
      urgency: clampScore(scores.urgency),
      nurturance: clampScore(scores.nurturance),
    },
    content_style: contentStyle,
    creative_format: creativeFormat,
    visual_style: visualStyle,
    is_ai_generated: normalizeAiFlag(raw?.is_ai_generated),
    funnel_stage: normalizeFunnelStage(raw?.funnel_stage),
    awareness_level: normalizeAwarenessLevel(raw?.awareness_level),
    seasonal_sale: seasonalSale,
    scene_description: sceneDescription,
    visual_tags: visualTags,
    creative_target: cleanText(raw?.creative_target, "General DTC shoppers", 260),
    persona: {
      age_range: cleanText(persona.age_range, "25-45", 32),
      gender: normalizeGender(persona.gender),
      summary: cleanText(persona.summary, "Value-driven online shoppers.", 260),
    },
    hook_type: cleanText(raw?.hook_type, "Direct benefit", 80),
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

function buildAnalysisPrompt(ad) {
  const lines = [
    `Brand: ${ad.brand_name || "Unknown"}`,
    `Market: ${ad.market || "GLOBAL"}`,
    `Format: ${ad.media_type || "image"}${ad.duration_seconds ? ` (${ad.duration_seconds}s)` : ""}`,
  ];
  if (ad.headline?.trim()) lines.push(`Headline: ${ad.headline.trim().slice(0, 220)}`);
  const hook = (ad.ai_hook_verbal || ad.extracted_hook || "").trim();
  if (hook) lines.push(`0-3s Hook: ${hook.slice(0, 260)}`);
  if (ad.primary_text?.trim()) lines.push(`Primary Copy: ${ad.primary_text.trim().slice(0, 1200)}`);
  if (ad.ai_transcript?.trim()) lines.push(`Spoken Transcript: ${ad.ai_transcript.trim().slice(0, 1400)}`);
  if (ad.cta_text?.trim()) lines.push(`CTA: ${ad.cta_text.trim().slice(0, 80)}`);
  if (ad.landing_page_path?.trim() || ad.landing_page_url?.trim()) {
    lines.push(`Landing Page: ${(ad.landing_page_path || ad.landing_page_url).slice(0, 180)}`);
  }
  if (Array.isArray(ad.tags) && ad.tags.length > 0) {
    lines.push(`Tags: ${ad.tags.slice(0, 8).join(", ")}`);
  }
  return lines.join("\n");
}

function buildEmbeddingText(ad, analysis) {
  const a = analysis || ad.ai_analysis || null;
  const hook = (ad.ai_hook_verbal || ad.extracted_hook || "").trim();
  const lines = [];
  if (a) {
    if (a.creative_format) lines.push(`Creative Format: ${a.creative_format}`);
    if (a.visual_style?.length) lines.push(`Visual Style: ${a.visual_style.join(", ")}`);
    if (a.is_ai_generated) lines.push(`AI Generated: ${a.is_ai_generated}`);
    if (a.funnel_stage) lines.push(`Funnel Stage: ${a.funnel_stage}`);
    if (a.awareness_level) lines.push(`Awareness: ${a.awareness_level}`);
    if (a.scene_description) lines.push(`Scene: ${a.scene_description}`);
    if (a.visual_tags?.length) lines.push(`Visual Tags: ${a.visual_tags.join(", ")}`);
    lines.push(`Visual Hook: ${a.visual_hook}`);
    lines.push(`Summary: ${a.semantic_summary}`);
    lines.push(`Style: ${a.content_style}`);
    lines.push(`Target: ${a.creative_target}`);
    lines.push(`Hook Type: ${a.hook_type}`);
    lines.push(`Persona: ${a.persona.gender} ${a.persona.age_range} — ${a.persona.summary}`);
  }
  if (ad.brand_name) lines.push(`Brand: ${ad.brand_name}`);
  if (ad.market || ad.media_type) lines.push(`Media: ${ad.media_type || "ad"} (${ad.market || "GLOBAL"})`);
  if (ad.headline?.trim()) lines.push(`Headline: ${ad.headline.trim().slice(0, 200)}`);
  if (hook) lines.push(`Hook: ${hook.slice(0, 260)}`);
  if (ad.primary_text?.trim()) lines.push(`Copy: ${ad.primary_text.trim().slice(0, 750)}`);
  if (ad.ai_transcript?.trim()) lines.push(`Transcript: ${ad.ai_transcript.trim().slice(0, 750)}`);
  if (ad.cta_text?.trim()) lines.push(`CTA: ${ad.cta_text.trim()}`);
  if (ad.landing_page_path?.trim()) lines.push(`LP: ${ad.landing_page_path.trim().slice(0, 120)}`);
  if (Array.isArray(ad.tags) && ad.tags.length > 0) lines.push(`Tags: ${ad.tags.slice(0, 10).join(", ")}`);
  return lines.join("\n").slice(0, 3200);
}

function isLikelyPermanentUrl(url) {
  if (!url || !/^https?:\/\//i.test(url.trim())) return false;
  try {
    const h = new URL(url.trim()).hostname.toLowerCase();
    return !h.includes("fbcdn.net") && !h.includes("fbsbx.com") && !h.includes("cdninstagram.com");
  } catch {
    return false;
  }
}

function resolveFfmpegBin() {
  if (fs.existsSync("/opt/homebrew/bin/ffmpeg")) return "/opt/homebrew/bin/ffmpeg";
  if (fs.existsSync("/usr/local/bin/ffmpeg")) return "/usr/local/bin/ffmpeg";
  return "ffmpeg";
}

const FFMPEG_BIN = resolveFfmpegBin();
let ffmpegAvailable = null;

async function hasFfmpeg() {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  try {
    await execFileAsync(FFMPEG_BIN, ["-version"], { timeout: 3000 });
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }
  return ffmpegAvailable;
}

/**
 * Extracts a single compact 2x2 storyboard JPEG (~30-50KB, ~258 visual tokens) from
 * up to the first 16s of a video so Gemini Flash-Lite sees visual progression across
 * 4 timestamps at 10x lower token cost than raw video ingestion.
 */
async function extractVideoStoryboard(ad) {
  if (ad.media_type !== "video" || !isLikelyPermanentUrl(ad.media_url)) return null;
  if (!(await hasFfmpeg())) return null;

  const tmpImg = path.join(
    os.tmpdir(),
    `flake-sb-${ad.id.replace(/[^a-z0-9_-]/gi, "")}-${Date.now()}.jpg`
  );
  try {
    await execFileAsync(
      FFMPEG_BIN,
      [
        "-y",
        "-loglevel",
        "error",
        "-t",
        "16",
        "-i",
        ad.media_url,
        "-vf",
        "fps=0.25,scale=256:-2,tile=2x2",
        "-frames:v",
        "1",
        "-q:v",
        "6",
        tmpImg,
      ],
      { timeout: 14_000 }
    );
    if (!fs.existsSync(tmpImg)) return null;
    const buf = fs.readFileSync(tmpImg);
    if (buf.byteLength < 500 || buf.byteLength > 2 * 1024 * 1024) return null;
    return {
      inlineData: {
        mimeType: "image/jpeg",
        data: buf.toString("base64"),
      },
    };
  } catch {
    return null;
  } finally {
    fs.rmSync(tmpImg, { force: true });
  }
}

async function fetchImagePart(ad) {
  const candidates = [
    ad.thumbnail_url,
    ad.fallback_image_url,
    ad.media_type === "image" ? ad.media_url : null,
    ad.carousel_cards?.[0]?.thumbnail_url,
  ].filter(Boolean);

  const ordered = [
    ...candidates.filter((u) => isLikelyPermanentUrl(u)),
    ...candidates.filter((u) => !isLikelyPermanentUrl(u)),
  ];

  for (const url of ordered) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (mime && !mime.startsWith("image/")) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) continue;
      return {
        inlineData: {
          mimeType: mime || "image/jpeg",
          data: buf.toString("base64"),
        },
      };
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function resolveVisualPartForAd(ad) {
  if (ad.media_type === "video") {
    const storyboard = await extractVideoStoryboard(ad);
    if (storyboard) return storyboard;
  }
  return fetchImagePart(ad);
}

function formatPgVector(values) {
  let sumSq = 0;
  for (const v of values) sumSq += v * v;
  const norm = sumSq > 0 ? Math.sqrt(sumSq) : 1;
  return `[${values.map((v) => Number((v / norm).toFixed(6))).join(",")}]`;
}

const RETRY_DELAYS_MS = [1200, 2500, 5000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status) {
  return status === 429 || status === 500 || status === 503;
}

async function embedTextOnly(text, apiKey, embeddingModel) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(embeddingModel)}:embedContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            model: `models/${embeddingModel}`,
            content: { parts: [{ text: text.slice(0, 6000) }] },
            taskType: "RETRIEVAL_DOCUMENT",
            outputDimensionality: EMBEDDING_DIM,
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (isRetryableStatus(res.status) && attempt < RETRY_DELAYS_MS.length) {
        await res.text().catch(() => "");
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`Embed API ${res.status}: ${t.slice(0, 200)}`);
      }
      const data = await res.json();
      const vals = data?.embedding?.values;
      if (!Array.isArray(vals) || vals.length !== EMBEDDING_DIM) {
        throw new Error(`Unexpected embedding length: ${vals?.length ?? 0}`);
      }
      return formatPgVector(vals);
    } catch (err) {
      lastError = err;
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
    }
  }
  throw lastError || new Error("Embed text failed");
}

async function embedAdMultimodal(text, visualPart, apiKey, embeddingModel) {
  if (!visualPart) {
    return embedTextOnly(text, apiKey, embeddingModel);
  }

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(embeddingModel)}:embedContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            model: `models/${embeddingModel}`,
            content: {
              parts: [
                { text: text.slice(0, 6000) },
                {
                  inline_data: {
                    mime_type: visualPart.inlineData.mimeType,
                    data: visualPart.inlineData.data,
                  },
                },
              ],
            },
            outputDimensionality: EMBEDDING_DIM,
          }),
          signal: AbortSignal.timeout(18_000),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const vals = data?.embedding?.values;
        if (Array.isArray(vals) && vals.length === EMBEDDING_DIM) {
          return formatPgVector(vals);
        }
        break;
      }
      if (isRetryableStatus(res.status) && attempt < RETRY_DELAYS_MS.length) {
        await res.text().catch(() => "");
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      // Non-429/5xx rejection on multimodal: fall back to text-only embedding
      break;
    } catch {
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
    }
  }

  return embedTextOnly(text, apiKey, embeddingModel);
}

async function buildGeminiRequestBody(ad, preloadedVisualPart = undefined) {
  const parts = [];
  const visualPart =
    preloadedVisualPart !== undefined
      ? preloadedVisualPart
      : await resolveVisualPartForAd(ad);
  if (visualPart) parts.push(visualPart);
  parts.push({ text: buildAnalysisPrompt(ad) });

  return {
    requestBody: {
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }],
      },
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
        mediaResolution: "MEDIA_RESOLUTION_LOW",
        thinkingConfig: { thinkingLevel: "minimal" },
        temperature: 0.2,
        maxOutputTokens: 768,
      },
    },
    visualPart,
  };
}

async function analyzeDirect(ad, apiKey, primaryModel) {
  const { requestBody, visualPart } = await buildGeminiRequestBody(ad);
  const models = Array.from(
    new Set([primaryModel, DEFAULT_ANALYSIS_MODEL, ...FALLBACK_ANALYSIS_MODELS])
  );
  let lastErr = "No candidate Gemini analysis model succeeded.";

  for (const model of models) {
    const res = await fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(40_000),
      }
    );
    if (
      res.status === 404 ||
      res.status === 429 ||
      res.status === 503 ||
      res.status === 500
    ) {
      const t = await res.text().catch(() => "");
      lastErr = `Generate API ${res.status} (${model}): ${t.slice(0, 200)}`;
      continue;
    }
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error(`Generate API ${res.status} (${model}): ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    const rawText =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim() || "";
    const parsed = JSON.parse(rawText);
    return { analysis: normalizeAiAnalysis(parsed, model), model, visualPart };
  }
  throw new Error(lastErr);
}

async function fetchCandidateAds(supabase, opts) {
  const rows = [];
  const pageSize = 500;
  let offset = 0;

  while (rows.length < opts.limit) {
    const take = Math.min(pageSize, opts.limit - rows.length);
    let query = supabase
      .from("adtrack_ads")
      .select("id, brand_id, brand_name, ai_analysis, ai_analyzed_at, creative_format, payload")
      .eq("is_custom_media", false)
      .order("started_running_at", { ascending: false })
      .range(offset, offset + take - 1);

    if (opts.brand) {
      query = query.or(`brand_id.eq.${opts.brand},brand_name.ilike.%${opts.brand}%`);
    }
    if (opts.embedOnly && opts.onlyUnanalyzed) {
      query = query.is("embedding", null);
    } else if (opts.reEnrichV1) {
      query = query.or("ai_analyzed_at.is.null,creative_format.is.null");
    } else if (opts.onlyUnanalyzed) {
      query = query.is("ai_analyzed_at", null);
    }

    const { data, error } = await query;
    if (error) throw new Error(`Supabase fetch failed: ${error.message}`);
    if (!data || data.length === 0) break;

    rows.push(...data);
    if (data.length < take) break;
    offset += take;
  }

  return rows;
}

function buildAdUpdatePayload(ad, analysis, usedModel, pgVec) {
  const update = {
    embedding: pgVec,
  };
  if (analysis) {
    update.ai_analysis = analysis;
    update.ai_analyzed_at = analysis.analyzed_at;
    update.creative_format = analysis.creative_format || null;
    update.funnel_stage = analysis.funnel_stage || null;
    update.awareness_level = analysis.awareness_level || null;
    update.is_ai_generated = analysis.is_ai_generated || null;
    update.visual_tags = Array.isArray(analysis.visual_tags) ? analysis.visual_tags : [];
    update.payload = {
      ...ad,
      ai_analysis: analysis,
      ai_analyzed_at: analysis.analyzed_at,
      ai_provider: usedModel || analysis.model,
    };
  }
  return update;
}

async function runDirectMode(supabase, rows, opts, apiKey, analysisModel, embeddingModel) {
  let completed = 0;
  let failed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < rows.length) {
      const idx = cursor++;
      const row = rows[idx];
      const ad = row.payload;
      try {
        let analysis = row.ai_analysis || ad.ai_analysis || null;
        let usedModel = analysis?.model || analysisModel;
        let visualPart = null;

        if (!opts.embedOnly) {
          const res = await analyzeDirect(ad, apiKey, analysisModel);
          analysis = res.analysis;
          usedModel = res.model;
          visualPart = res.visualPart;
        } else {
          visualPart = await fetchImagePart(ad);
        }

        const embedStr = buildEmbeddingText(ad, analysis);
        const pgVec = await embedAdMultimodal(embedStr, visualPart, apiKey, embeddingModel);

        const update = buildAdUpdatePayload(
          ad,
          opts.embedOnly ? null : analysis,
          usedModel,
          pgVec
        );

        const { error: upErr } = await supabase
          .from("adtrack_ads")
          .update(update)
          .eq("id", row.id);
        if (upErr) throw new Error(upErr.message);

        completed += 1;
        if (completed % 10 === 0 || completed === rows.length) {
          console.log(
            `[${completed + failed}/${rows.length}] ok=${completed} failed=${failed} (last: ${row.brand_name} / ${analysis?.creative_format || "-"} / ${analysis?.funnel_stage || "-"})`
          );
        }
      } catch (err) {
        failed += 1;
        console.error(`[FAIL] ${row.id} (${row.brand_name}): ${err.message}`);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(opts.concurrency, rows.length) },
    () => worker()
  );
  await Promise.all(workers);
  console.log(`\nDone! Enriched ${completed}/${rows.length} ads (${failed} failed).`);
}

async function submitBatchJob(rows, opts, apiKey, analysisModel) {
  const outDir = path.resolve(process.cwd(), ".tmp");
  fs.mkdirSync(outDir, { recursive: true });
  const jsonlPath = opts.out
    ? path.resolve(process.cwd(), opts.out)
    : path.join(outDir, `gemini-batch-${Date.now()}.jsonl`);

  console.log(`Building Gemini Batch API JSONL for ${rows.length} ads -> ${jsonlPath} ...`);
  const stream = fs.createWriteStream(jsonlPath, { encoding: "utf8" });

  let built = 0;
  for (const row of rows) {
    const ad = row.payload;
    const { requestBody } = await buildGeminiRequestBody(ad);
    const line = JSON.stringify({
      key: row.id,
      request: requestBody,
    });
    stream.write(`${line}\n`);
    built += 1;
    if (built % 50 === 0 || built === rows.length) {
      console.log(`  Prepared ${built}/${rows.length} batch entries...`);
    }
  }
  await new Promise((resolve, reject) => {
    stream.on("finish", resolve);
    stream.on("error", reject);
    stream.end();
  });

  if (opts.dryRun) {
    console.log(`Dry run complete. JSONL written to ${jsonlPath} (not uploaded).`);
    return;
  }

  const fileBuf = fs.readFileSync(jsonlPath);
  const uploadUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?uploadType=media`;
  const upRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/jsonl",
      "X-Goog-Upload-Protocol": "raw",
      "x-goog-api-key": apiKey,
    },
    body: fileBuf,
  });

  if (!upRes.ok) {
    const errText = await upRes.text().catch(() => "");
    throw new Error(`Gemini File Upload failed (${upRes.status}): ${errText.slice(0, 300)}`);
  }

  const uploaded = await upRes.json();
  const fileName = uploaded?.file?.name || uploaded?.name;
  if (!fileName) {
    throw new Error(`Unexpected file upload response: ${JSON.stringify(uploaded).slice(0, 300)}`);
  }
  console.log(`Uploaded JSONL file: ${fileName}`);

  const batchRes = await fetch(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(analysisModel)}:batchGenerateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        batch: {
          display_name: `flake-ad-enrichment-v2-${Date.now()}`,
          input_config: {
            file_name: fileName,
          },
        },
      }),
    }
  );

  if (!batchRes.ok) {
    const errText = await batchRes.text().catch(() => "");
    throw new Error(`Gemini Batch Submit failed (${batchRes.status}): ${errText.slice(0, 300)}`);
  }

  const job = await batchRes.json();
  const jobName = job?.name;
  console.log(`\nBatch job submitted successfully!`);
  console.log(`Job Name: ${jobName}`);
  console.log(
    `Poll & ingest when complete:\n  node scripts/batch-enrich-ads.mjs --mode=batch --poll=${jobName}\n`
  );
}

async function pollAndIngestBatchJob(
  supabase,
  jobName,
  apiKey,
  analysisModel,
  embeddingModel,
  concurrency = 12
) {
  const statusRes = await fetch(`${GEMINI_API_BASE}/${jobName}`, {
    headers: { "x-goog-api-key": apiKey },
  });
  if (!statusRes.ok) {
    const t = await statusRes.text().catch(() => "");
    throw new Error(`Batch poll failed (${statusRes.status}): ${t.slice(0, 300)}`);
  }

  const job = await statusRes.json();
  const state = job?.metadata?.state || job?.state || (job?.done ? "JOB_STATE_SUCCEEDED" : "PENDING");
  console.log(`Batch Job: ${jobName}`);
  console.log(`State:     ${state}`);
  if (job?.metadata?.batchStats) {
    console.log(`Stats:     ${JSON.stringify(job.metadata.batchStats)}`);
  }

  if (!job.done && state !== "JOB_STATE_SUCCEEDED" && state !== "BATCH_STATE_SUCCEEDED") {
    console.log("Job is still running. Re-run the same --poll command later.");
    return;
  }

  const resultFile =
    job?.response?.responsesFile ||
    job?.dest?.fileName ||
    job?.metadata?.output?.responsesFile;

  if (!resultFile) {
    throw new Error(`No output file found in completed batch job: ${JSON.stringify(job).slice(0, 400)}`);
  }

  console.log(`Downloading results from ${resultFile} ...`);
  const dlRes = await fetch(
    `https://generativelanguage.googleapis.com/download/v1beta/${resultFile}:download?alt=media`,
    {
      headers: { "x-goog-api-key": apiKey },
    }
  );
  if (!dlRes.ok) {
    const t = await dlRes.text().catch(() => "");
    throw new Error(`Result download failed (${dlRes.status}): ${t.slice(0, 300)}`);
  }

  const text = await dlRes.text();
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  console.log(`Parsed ${lines.length} batch results; prefetching Supabase rows in 200-item chunks...`);

  const parsedEntries = [];
  let failed = 0;

  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      const adId = entry.key;
      const rawText =
        entry?.response?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("")
          .trim() || "";
      if (!adId || !rawText) {
        failed += 1;
        continue;
      }
      const parsed = JSON.parse(rawText);
      parsedEntries.push({ adId, parsed });
    } catch {
      failed += 1;
    }
  }

  const existingById = new Map();
  const allIds = parsedEntries.map((e) => e.adId);
  for (let i = 0; i < allIds.length; i += 200) {
    const chunkIds = allIds.slice(i, i + 200);
    const { data: rows, error: selErr } = await supabase
      .from("adtrack_ads")
      .select("id, payload, creative_format, embedding")
      .in("id", chunkIds);
    if (selErr) {
      throw new Error(`Supabase prefetch failed: ${selErr.message}`);
    }
    for (const r of rows || []) {
      existingById.set(r.id, r);
    }
  }

  const pendingEntries = [];
  let skipped = 0;
  for (const item of parsedEntries) {
    const row = existingById.get(item.adId);
    if (!row?.payload) {
      failed += 1;
      continue;
    }
    if (row.creative_format && row.embedding) {
      skipped += 1;
      continue;
    }
    pendingEntries.push({ ...item, ad: row.payload });
  }

  console.log(
    `Ingesting ${pendingEntries.length} pending ads (skipped=${skipped}, pre-failed=${failed}, concurrency=${concurrency})...`
  );

  let ingested = 0;
  let processed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < pendingEntries.length) {
      const idx = cursor++;
      const { adId, parsed, ad } = pendingEntries[idx];
      try {
        const analysis = normalizeAiAnalysis(parsed, analysisModel);
        const thumbPart = await fetchImagePart(ad);
        const pgVec = await embedAdMultimodal(
          buildEmbeddingText(ad, analysis),
          thumbPart,
          apiKey,
          embeddingModel
        );
        const update = buildAdUpdatePayload(ad, analysis, analysisModel, pgVec);
        const { error: upErr } = await supabase
          .from("adtrack_ads")
          .update(update)
          .eq("id", adId);
        if (upErr) throw new Error(upErr.message);
        ingested += 1;
      } catch (err) {
        failed += 1;
        console.error(`  [INGEST FAIL] ${adId}: ${err.message}`);
      } finally {
        processed += 1;
        if (processed % 50 === 0 || processed === pendingEntries.length) {
          console.log(
            `  Ingested ${ingested}/${pendingEntries.length} (skipped=${skipped}, failed=${failed})`
          );
        }
      }
    }
  }

  if (pendingEntries.length > 0) {
    const workers = Array.from(
      { length: Math.min(concurrency, pendingEntries.length) },
      () => worker()
    );
    await Promise.all(workers);
  }

  console.log(
    `\nBatch ingest complete! Ingested ${ingested}/${lines.length} (skipped=${skipped}, failed=${failed}).`
  );
}

async function main() {
  loadDotEnv(path.resolve(process.cwd(), ".env.local"));
  loadDotEnv(path.resolve(process.cwd(), ".env"));

  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Flake Batch AI Enrichment v2 Script
Flags:
  --mode=direct|batch   Execution mode (default: direct; batch = 50% Gemini Batch API discount)
  --limit=50|all        Max ads to process (default: 50)
  --brand=<id|name>     Optional brand filter
  --only-unanalyzed     Skip already-analyzed ads (default unless --force/--re-enrich-v1)
  --re-enrich-v1        Upgrade ads missing v2 taxonomy (creative_format, funnel_stage, awareness)
  --force               Re-analyze all matched ads
  --embed-only          Only generate 768-dim multimodal pgvector embeddings
  --concurrency=5       Parallel workers in direct mode (default: 5, max: 20)
  --poll=<jobName>      Poll & ingest a submitted Gemini Batch API job
  --out=<file.jsonl>    Custom JSONL path for batch mode
  --dry-run             Show candidate count and USD/DKK cost estimate without calling Gemini`);
    return;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const apiKey =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    null;
  const analysisModel = process.env.GEMINI_ANALYSIS_MODEL?.trim() || DEFAULT_ANALYSIS_MODEL;
  const embeddingModel = process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;

  if (opts.pollAll) {
    if (!apiKey) throw new Error("GEMINI_API_KEY is required for --poll-all");
    const jobsPath = path.resolve(process.cwd(), ".tmp/active-batch-jobs.json");
    if (!fs.existsSync(jobsPath)) {
      throw new Error("No .tmp/active-batch-jobs.json file found.");
    }
    const jobs = JSON.parse(fs.readFileSync(jobsPath, "utf8"));
    const ingestConcurrency = Math.min(24, Math.max(1, opts.concurrency || 12));
    for (const j of jobs) {
      console.log(`\n=== Polling Part ${j.part || "?"}: ${j.jobName} ===`);
      await pollAndIngestBatchJob(
        supabase,
        j.jobName,
        apiKey,
        analysisModel,
        embeddingModel,
        ingestConcurrency
      );
    }
    return;
  }

  if (opts.poll) {
    if (!apiKey) throw new Error("GEMINI_API_KEY is required for --poll");
    const ingestConcurrency = Math.min(24, Math.max(1, opts.concurrency || 12));
    await pollAndIngestBatchJob(
      supabase,
      opts.poll,
      apiKey,
      analysisModel,
      embeddingModel,
      ingestConcurrency
    );
    return;
  }

  const rows = await fetchCandidateAds(supabase, opts);
  printCostEstimate(rows.length, opts);

  if (rows.length === 0) {
    console.log("No ads matched the criteria. Nothing to do.");
    return;
  }

  if (opts.dryRun) {
    console.log("Dry run complete. Re-run without --dry-run once GEMINI_API_KEY is set.");
    return;
  }

  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set in environment / .env.local. Add GEMINI_API_KEY or pass --dry-run."
    );
  }

  if (opts.mode === "batch") {
    await submitBatchJob(rows, opts, apiKey, analysisModel);
  } else {
    await runDirectMode(supabase, rows, opts, apiKey, analysisModel, embeddingModel);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err.message || err);
  process.exit(1);
});
