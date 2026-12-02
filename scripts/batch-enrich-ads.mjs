#!/usr/bin/env node
/**
 * Flake Budget-Friendly Batch AI Enrichment & pgvector Embedding Script
 *
 * Usage:
 *   # Preview count & exact USD/DKK cost estimate (no API calls):
 *   node scripts/batch-enrich-ads.mjs --limit=50 --dry-run
 *
 *   # Direct concurrent mode (fast for small/medium batches):
 *   node scripts/batch-enrich-ads.mjs --mode=direct --limit=50 --only-unanalyzed --concurrency=5
 *   node scripts/batch-enrich-ads.mjs --mode=direct --brand=bloon-paris --limit=100
 *
 *   # Ultra-cheap embeddings-only backfill (enables instant pgvector semantic search):
 *   node scripts/batch-enrich-ads.mjs --mode=direct --embed-only --limit=500 --concurrency=8
 *
 *   # Gemini Batch API mode (50% cost discount — ~12 DKK for all 5,872 ads!):
 *   node scripts/batch-enrich-ads.mjs --mode=batch --limit=1000 --only-unanalyzed
 *   node scripts/batch-enrich-ads.mjs --mode=batch --poll=batches/<job_id>
 */

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_ANALYSIS_MODEL = "gemini-3.1-flash-lite";
const FALLBACK_ANALYSIS_MODELS = [
  "gemini-3.1-flash-lite-preview",
  "gemini-2.5-flash-lite",
];
const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIM = 768;
const USD_TO_DKK = 6.9;

// Verified Gemini 3.1 Flash-Lite + Embedding pricing (USD per 1M tokens)
const PRICING = {
  directInputPer1M: 0.25,
  directOutputPer1M: 1.5,
  batchInputPer1M: 0.125, // 50% off
  batchOutputPer1M: 0.75, // 50% off
  embedPer1M: 0.15,
  avgAnalysisInputTokens: 650, // thumbnail (MEDIA_RESOLUTION_LOW ~280 tok) + prompt/copy/transcript
  avgAnalysisOutputTokens: 280,
  avgEmbedTokens: 350,
};

const SYSTEM_INSTRUCTION = `You are a senior DTC Meta Ads creative strategist (Foreplay-style). Analyze the ad creative and return ONLY valid JSON matching the schema.
Rules:
- scores (0-100 integer each): rate psychological triggers present in the creative: curiosity, empowerment, achievement, fear, urgency, nurturance.
- content_style: concise 2-4 word creative format (e.g. "Product Demonstration", "UGC Testimonial", "Before & After", "Founder Story", "Editorial Static", "Us vs Them", "Problem-Solution Demo").
- creative_target: 1 crisp sentence describing the target customer and core desire or pain point.
- persona: target demographic age_range (e.g. "25-50"), gender ("Woman", "Man", or "All"), and 1-sentence summary.
- hook_type: concise opening hook pattern (e.g. "Curiosity gap", "Pain-point callout", "Before/after", "Social proof", "Offer anchor", "Pattern interrupt").
- visual_hook: 1 sentence describing the opening visual scroll-stopper.
- semantic_summary: 2-sentence search-optimized summary covering product, angle, format, hook, and audience (include English terms plus key native terms if non-English).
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
    force: false,
    embedOnly: false,
    concurrency: 5,
    dryRun: false,
    poll: null,
    out: null,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--only-unanalyzed") opts.onlyUnanalyzed = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--embed-only") opts.embedOnly = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg.startsWith("--mode=")) opts.mode = arg.slice("--mode=".length).toLowerCase();
    else if (arg.startsWith("--limit=")) {
      const raw = arg.slice("--limit=".length).toLowerCase();
      opts.limit = raw === "all" ? 100_000 : Math.max(1, Number(raw) || 50);
    } else if (arg.startsWith("--brand=")) opts.brand = arg.slice("--brand=".length).trim();
    else if (arg.startsWith("--concurrency=")) {
      opts.concurrency = Math.min(20, Math.max(1, Number(arg.slice("--concurrency=".length)) || 5));
    } else if (arg.startsWith("--poll=")) opts.poll = arg.slice("--poll=".length).trim();
    else if (arg.startsWith("--out=")) opts.out = arg.slice("--out=".length).trim();
  }

  // Default to only-unanalyzed unless --force is explicitly passed
  if (!opts.force) {
    opts.onlyUnanalyzed = true;
  }

  return opts;
}

function printCostEstimate(count, opts) {
  const embedUsd = (count * PRICING.avgEmbedTokens * PRICING.embedPer1M) / 1_000_000;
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

  console.log("\n=== Estimated Cost ===");
  console.log(`Ads queued:     ${count}`);
  console.log(`Mode:           ${opts.mode}${opts.embedOnly ? " (embed-only)" : ""}`);
  if (!opts.embedOnly) {
    console.log(
      `AI Analysis:    $${analysisUsd.toFixed(4)} USD (${(analysisUsd * USD_TO_DKK).toFixed(2)} DKK)${opts.mode === "batch" ? " [50% Batch discount]" : ""}`
    );
  }
  console.log(`Embeddings:     $${embedUsd.toFixed(4)} USD (${(embedUsd * USD_TO_DKK).toFixed(2)} DKK)`);
  console.log(`Total Est.:     $${totalUsd.toFixed(4)} USD (~${totalDkk.toFixed(2)} DKK)`);
  console.log("======================\n");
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

function normalizeAiAnalysis(raw, model, analyzedAt = new Date().toISOString()) {
  const scores = raw?.scores && typeof raw.scores === "object" ? raw.scores : {};
  const persona = raw?.persona && typeof raw.persona === "object" ? raw.persona : {};
  const takeaways = Array.isArray(raw?.key_takeaways)
    ? raw.key_takeaways.map((t) => cleanText(t, "", 200)).filter(Boolean).slice(0, 3)
    : [];

  return {
    scores: {
      curiosity: clampScore(scores.curiosity),
      empowerment: clampScore(scores.empowerment),
      achievement: clampScore(scores.achievement),
      fear: clampScore(scores.fear),
      urgency: clampScore(scores.urgency),
      nurturance: clampScore(scores.nurturance),
    },
    content_style: cleanText(raw?.content_style, "Direct Response", 80),
    creative_target: cleanText(raw?.creative_target, "General DTC shoppers", 260),
    persona: {
      age_range: cleanText(persona.age_range, "25-45", 32),
      gender: normalizeGender(persona.gender),
      summary: cleanText(persona.summary, "Value-driven online shoppers.", 260),
    },
    hook_type: cleanText(raw?.hook_type, "Direct benefit", 80),
    visual_hook: cleanText(
      raw?.visual_hook,
      "Product-focused opening frame clarifying the core offer.",
      260
    ),
    semantic_summary: cleanText(
      raw?.semantic_summary,
      "Performance ad creative focused on product benefits and direct conversion.",
      500
    ),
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
  if (ad.brand_name) lines.push(`Brand: ${ad.brand_name}`);
  if (ad.market || ad.media_type) lines.push(`Format: ${ad.media_type || "ad"} (${ad.market || "GLOBAL"})`);
  if (ad.headline?.trim()) lines.push(`Headline: ${ad.headline.trim().slice(0, 200)}`);
  if (hook) lines.push(`Hook: ${hook.slice(0, 260)}`);
  if (ad.primary_text?.trim()) lines.push(`Copy: ${ad.primary_text.trim().slice(0, 900)}`);
  if (ad.ai_transcript?.trim()) lines.push(`Transcript: ${ad.ai_transcript.trim().slice(0, 900)}`);
  if (ad.cta_text?.trim()) lines.push(`CTA: ${ad.cta_text.trim()}`);
  if (ad.landing_page_path?.trim()) lines.push(`LP: ${ad.landing_page_path.trim().slice(0, 120)}`);
  if (Array.isArray(ad.tags) && ad.tags.length > 0) lines.push(`Tags: ${ad.tags.slice(0, 10).join(", ")}`);
  if (a) {
    lines.push(`Style: ${a.content_style}`);
    lines.push(`Target: ${a.creative_target}`);
    lines.push(`Hook Type: ${a.hook_type}`);
    lines.push(`Visual Hook: ${a.visual_hook}`);
    lines.push(`Persona: ${a.persona.gender} ${a.persona.age_range} — ${a.persona.summary}`);
    lines.push(`Summary: ${a.semantic_summary}`);
    if (Array.isArray(a.key_takeaways) && a.key_takeaways.length > 0) {
      lines.push(`Takeaways: ${a.key_takeaways.join(" | ")}`);
    }
  }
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

function formatPgVector(values) {
  let sumSq = 0;
  for (const v of values) sumSq += v * v;
  const norm = sumSq > 0 ? Math.sqrt(sumSq) : 1;
  return `[${values.map((v) => Number((v / norm).toFixed(6))).join(",")}]`;
}

async function embedText(text, apiKey, embeddingModel) {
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
}

async function buildGeminiRequestBody(ad, includeImage = true) {
  const parts = [];
  if (includeImage) {
    const img = await fetchImagePart(ad);
    if (img) parts.push(img);
  }
  parts.push({ text: buildAnalysisPrompt(ad) });

  return {
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }],
    },
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
      mediaResolution: "MEDIA_RESOLUTION_LOW",
      temperature: 0.2,
      maxOutputTokens: 512,
    },
  };
}

async function analyzeDirect(ad, apiKey, primaryModel) {
  const body = await buildGeminiRequestBody(ad, true);
  const models = Array.from(new Set([primaryModel, DEFAULT_ANALYSIS_MODEL, ...FALLBACK_ANALYSIS_MODELS]));

  for (const model of models) {
    const res = await fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(35_000),
      }
    );
    if (res.status === 404) continue;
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
    return { analysis: normalizeAiAnalysis(parsed, model), model };
  }
  throw new Error("No candidate Gemini analysis model was found (404).");
}

async function fetchCandidateAds(supabase, opts) {
  const rows = [];
  const pageSize = 500;
  let offset = 0;

  while (rows.length < opts.limit) {
    const take = Math.min(pageSize, opts.limit - rows.length);
    let query = supabase
      .from("adtrack_ads")
      .select("id, brand_id, brand_name, ai_analysis, ai_analyzed_at, payload")
      .eq("is_custom_media", false)
      .order("started_running_at", { ascending: false })
      .range(offset, offset + take - 1);

    if (opts.brand) {
      query = query.or(`brand_id.eq.${opts.brand},brand_name.ilike.%${opts.brand}%`);
    }
    if (opts.embedOnly && opts.onlyUnanalyzed) {
      query = query.is("embedding", null);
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

        if (!opts.embedOnly) {
          const res = await analyzeDirect(ad, apiKey, analysisModel);
          analysis = res.analysis;
          usedModel = res.model;
        }

        const embedStr = buildEmbeddingText(ad, analysis);
        const pgVec = await embedText(embedStr, apiKey, embeddingModel);

        const update = {
          embedding: pgVec,
        };
        if (!opts.embedOnly && analysis) {
          update.ai_analysis = analysis;
          update.ai_analyzed_at = analysis.analyzed_at;
          update.payload = {
            ...ad,
            ai_analysis: analysis,
            ai_analyzed_at: analysis.analyzed_at,
            ai_provider: usedModel,
          };
        }

        const { error: upErr } = await supabase
          .from("adtrack_ads")
          .update(update)
          .eq("id", row.id);
        if (upErr) throw new Error(upErr.message);

        completed += 1;
        if (completed % 10 === 0 || completed === rows.length) {
          console.log(`[${completed + failed}/${rows.length}] ok=${completed} failed=${failed} (last: ${row.brand_name} / ${row.id})`);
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
    const reqBody = await buildGeminiRequestBody(ad, true);
    const line = JSON.stringify({
      key: row.id,
      request: reqBody,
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

  // Upload JSONL via Gemini Files API (resumable/simple upload)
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

  // Create Batch Job (50% cost discount)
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
          display_name: `flake-ad-enrichment-${Date.now()}`,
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
  console.log(`Poll & ingest when complete:\n  node scripts/batch-enrich-ads.mjs --mode=batch --poll=${jobName}\n`);
}

async function pollAndIngestBatchJob(supabase, jobName, apiKey, analysisModel, embeddingModel) {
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

  if (!job.done && state !== "JOB_STATE_SUCCEEDED") {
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
  console.log(`Ingesting ${lines.length} batch results into Supabase...`);

  let ingested = 0;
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
      const analysis = normalizeAiAnalysis(parsed, analysisModel);

      const { data: existing } = await supabase
        .from("adtrack_ads")
        .select("payload")
        .eq("id", adId)
        .maybeSingle();

      if (!existing?.payload) {
        failed += 1;
        continue;
      }

      const ad = existing.payload;
      const pgVec = await embedText(buildEmbeddingText(ad, analysis), apiKey, embeddingModel);

      const { error: upErr } = await supabase
        .from("adtrack_ads")
        .update({
          ai_analysis: analysis,
          ai_analyzed_at: analysis.analyzed_at,
          embedding: pgVec,
          payload: {
            ...ad,
            ai_analysis: analysis,
            ai_analyzed_at: analysis.analyzed_at,
            ai_provider: analysisModel,
          },
        })
        .eq("id", adId);

      if (upErr) throw new Error(upErr.message);
      ingested += 1;
      if (ingested % 25 === 0 || ingested === lines.length) {
        console.log(`  Ingested ${ingested}/${lines.length} (failed=${failed})`);
      }
    } catch (err) {
      failed += 1;
      console.error(`  [INGEST FAIL]: ${err.message}`);
    }
  }

  console.log(`\nBatch ingest complete! Ingested ${ingested}/${lines.length} (${failed} failed).`);
}

async function main() {
  loadDotEnv(path.resolve(process.cwd(), ".env.local"));
  loadDotEnv(path.resolve(process.cwd(), ".env"));

  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Flake Batch AI Enrichment Script
Flags:
  --mode=direct|batch   Execution mode (default: direct; batch = 50% Gemini Batch API discount)
  --limit=50|all        Max ads to process (default: 50)
  --brand=<id|name>     Optional brand filter
  --only-unanalyzed     Skip already-analyzed ads (default unless --force)
  --force               Re-analyze already-analyzed ads
  --embed-only          Only generate 768-dim pgvector embeddings (ultra-cheap)
  --concurrency=5       Parallel workers in direct mode (default: 5, max: 20)
  --poll=<jobName>      Poll & ingest a submitted Gemini Batch API job
  --out=<file.jsonl>    Custom JSONL path for batch mode
  --dry-run             Show candidate count and USD/DKK cost estimate without calling Gemini`);
    return;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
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

  if (opts.poll) {
    if (!apiKey) throw new Error("GEMINI_API_KEY is required for --poll");
    await pollAndIngestBatchJob(supabase, opts.poll, apiKey, analysisModel, embeddingModel);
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
