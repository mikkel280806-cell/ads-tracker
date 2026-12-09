#!/usr/bin/env node
/**
 * Backfills `seasonal_sale` tags in `ai_analysis`, `payload->'ai_analysis'`,
 * and `visual_tags` across all non-custom ads in Supabase Postgres.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const SEASONAL_PATTERNS = [
  {
    tag: "Black Friday",
    regex: /\b(black\s*friday|bfcm|black\s*week|black\s*month|black[\s-]?friday)\b/i,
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

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const rawLine of fs.readFileSync(filePath, "utf8").split("\n")) {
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
    if (!process.env[key]) process.env[key] = val;
  }
}

function detectFromRow(row) {
  const ai = row.ai_analysis || row.payload?.ai_analysis || {};
  const parts = [
    row.headline,
    row.primary_text,
    row.extracted_hook,
    row.payload?.ai_transcript,
    row.landing_page_url,
    row.landing_page_path,
    ai.scene_description,
    ai.semantic_summary,
    ai.visual_hook,
    ...(Array.isArray(ai.visual_tags) ? ai.visual_tags : []),
    ...(Array.isArray(row.payload?.tags) ? row.payload.tags : []),
  ]
    .filter(Boolean)
    .join(" ");

  for (const { tag, regex } of SEASONAL_PATTERNS) {
    if (regex.test(parts)) return tag;
  }
  return null;
}

async function main() {
  loadEnvFile(path.resolve(process.cwd(), ".env.local"));
  const rawConn = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
  if (!rawConn) throw new Error("Missing POSTGRES_URL_NON_POOLING / POSTGRES_URL");

  const u = new URL(rawConn);
  u.searchParams.delete("sslmode");
  const client = new Client({
    connectionString: u.toString(),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const res = await client.query(`
    SELECT id, headline, primary_text, extracted_hook, landing_page_url, landing_page_path, ai_analysis, visual_tags, payload
    FROM public.adtrack_ads
    WHERE brand_id <> 'custom-media'
  `);

  const counts = {};
  const updates = [];

  for (const row of res.rows) {
    const tag = detectFromRow(row);
    if (!tag) continue;
    counts[tag] = (counts[tag] || 0) + 1;

    const existingTags = Array.isArray(row.visual_tags) ? row.visual_tags : [];
    const mergedVisualTags = Array.from(
      new Set([...existingTags, "seasonal sale", tag.toLowerCase()])
    );

    const existingAi = row.ai_analysis && typeof row.ai_analysis === "object" ? row.ai_analysis : {};
    const existingPayload = row.payload && typeof row.payload === "object" ? row.payload : {};

    const alreadyMatched =
      existingAi.seasonal_sale === tag &&
      existingTags.includes("seasonal sale") &&
      existingTags.includes(tag.toLowerCase());
    if (alreadyMatched) continue;

    const nextAi = { ...existingAi, seasonal_sale: tag, visual_tags: mergedVisualTags };
    const nextPayload = {
      ...existingPayload,
      ai_analysis: {
        ...(existingPayload.ai_analysis || existingAi || {}),
        seasonal_sale: tag,
        visual_tags: mergedVisualTags,
      },
    };

    updates.push({
      id: row.id,
      ai_analysis: nextAi,
      visual_tags: mergedVisualTags,
      payload: nextPayload,
    });
  }

  console.log(`Matched ${Object.values(counts).reduce((a, b) => a + b, 0)} seasonal ads across ${res.rows.length} rows.`);
  console.log("Breakdown by seasonal tag:", counts);
  console.log(`Updating ${updates.length} rows in Supabase...`);

  const BATCH = 50;
  for (let i = 0; i < updates.length; i += BATCH) {
    const chunk = updates.slice(i, i + BATCH);
    await client.query("BEGIN");
    for (const uRow of chunk) {
      await client.query(
        `UPDATE public.adtrack_ads
         SET ai_analysis = $2::jsonb,
             visual_tags = $3::text[],
             payload = $4::jsonb
         WHERE id = $1`,
        [uRow.id, JSON.stringify(uRow.ai_analysis), uRow.visual_tags, JSON.stringify(uRow.payload)]
      );
    }
    await client.query("COMMIT");
  }

  const verify = await client.query(`
    SELECT ai_analysis->>'seasonal_sale' AS tag, count(*)
    FROM public.adtrack_ads
    WHERE ai_analysis ? 'seasonal_sale' AND (ai_analysis->>'seasonal_sale') IS NOT NULL
    GROUP BY 1
    ORDER BY 2 DESC
  `);
  console.log("DB Verified Seasonal Counts:", verify.rows);
  await client.end();
}

main().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
