#!/usr/bin/env node
/**
 * Detects static-image ads wrapped in .mp4 containers (Meta DCO/Advantage+ music/slideshow/low-fps
 * static graphics) and reclassifies them from media_type='video' to media_type='image'.
 *
 * Usage:
 *   NODE_PATH="/Users/mikkel/.npm/_npx/864e7785ecba5ce2/node_modules" node scripts/fix-static-video-ads.mjs --dry-run
 *   NODE_PATH="/Users/mikkel/.npm/_npx/864e7785ecba5ce2/node_modules" node scripts/fix-static-video-ads.mjs --apply
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const text = fs.readFileSync(envPath, "utf8");
  const env = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = loadEnvLocal();
const R2_ACCOUNT_ID = env.R2_ACCOUNT_ID;
const R2_BUCKET_NAME = env.R2_BUCKET_NAME;
const R2_ACCESS_KEY_ID = env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = env.R2_SECRET_ACCESS_KEY;
const R2_PUBLIC_URL = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function encodeR2Path(key) {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

async function listR2Page(token) {
  const host = `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const params = new URLSearchParams({ "list-type": "2", prefix: "ads/" });
  if (token) params.set("continuation-token", token);
  const canonicalQS = [...params.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const payloadHash = sha256("");
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalReq = `GET\n/${R2_BUCKET_NAME}\n${canonicalQS}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const strToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalReq)}`;
  const kSigning = hmac(
    hmac(hmac(hmac("AWS4" + R2_SECRET_ACCESS_KEY, dateStamp), "auto"), "s3"),
    "aws4_request"
  );
  const sig = crypto.createHmac("sha256", kSigning).update(strToSign).digest("hex");
  const resp = await fetch(`https://${host}/${R2_BUCKET_NAME}?${canonicalQS}`, {
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${R2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`,
    },
  });
  const xml = await resp.text();
  if (!resp.ok) {
    throw new Error(`R2 ListObjectsV2 failed (${resp.status}): ${xml.slice(0, 200)}`);
  }
  const items = [];
  const re = /<Contents>.*?<Key>(.*?)<\/Key>.*?<Size>(\d+)<\/Size>.*?<\/Contents>/gs;
  let m;
  while ((m = re.exec(xml))) {
    items.push({ key: m[1].replace(/&amp;/g, "&"), size: Number(m[2]) });
  }
  const nextM = xml.match(/<NextContinuationToken>(.*?)<\/NextContinuationToken>/);
  return {
    items,
    nextToken: nextM ? nextM[1].replace(/&amp;/g, "&") : null,
  };
}

function createPresignedR2GetUrl(key, expiresSec = 600) {
  const host = `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${R2_BUCKET_NAME}/${encodeR2Path(key)}`;
  const params = new URLSearchParams({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${R2_ACCESS_KEY_ID}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expiresSec),
    "X-Amz-SignedHeaders": "host",
  });
  const canonicalQS = [...params.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const canonicalReq = `GET\n${canonicalUri}\n${canonicalQS}\nhost:${host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const strToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalReq)}`;
  const kSigning = hmac(
    hmac(hmac(hmac("AWS4" + R2_SECRET_ACCESS_KEY, dateStamp), "auto"), "s3"),
    "aws4_request"
  );
  const sig = crypto.createHmac("sha256", kSigning).update(strToSign).digest("hex");
  return `https://${host}${canonicalUri}?${canonicalQS}&X-Amz-Signature=${sig}`;
}

function extractR2Key(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.replace(/^\/+/, ""));
  } catch {
    return url.replace(/^https?:\/\/[^/]+\//, "");
  }
}

function parseFps(rateStr) {
  if (!rateStr || typeof rateStr !== "string") return 0;
  const parts = rateStr.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den;
    }
  }
  const n = Number(rateStr);
  return Number.isFinite(n) ? n : 0;
}

function isVideoUrl(url) {
  return /\.(mp4|webm|mov|m4v|m3u8)(\?|#|$)/i.test(url || "");
}

function probeVideoMotion(url) {
  const probe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size,bit_rate:stream=codec_type,bit_rate,nb_frames,r_frame_rate,width,height",
      "-of",
      "json",
      url,
    ],
    { encoding: "utf8", timeout: 10_000 }
  );
  if (probe.status !== 0 || !probe.stdout) {
    return { error: (probe.stderr || "ffprobe failed").slice(0, 120) };
  }
  let meta;
  try {
    meta = JSON.parse(probe.stdout);
  } catch {
    return { error: "ffprobe json parse failed" };
  }
  const vs = (meta.streams || []).find((s) => s.codec_type === "video") || {};
  const as = (meta.streams || []).find((s) => s.codec_type === "audio");
  const duration = Number(meta.format?.duration || 0);
  const size = Number(meta.format?.size || 0);
  const vbrKbps = vs.bit_rate
    ? Math.round(Number(vs.bit_rate) / 1000)
    : Math.round(Number(meta.format?.bit_rate || 0) / 1000);
  const fps = parseFps(vs.r_frame_rate);
  const nbFrames = Number(vs.nb_frames || 0);
  const hasAudio = Boolean(as);

  // Fast-path Rule 1: Low-FPS / Slideshow before downloading frames with ffmpeg
  if ((fps > 0 && fps <= 6) || (nbFrames > 0 && nbFrames <= 15 && duration >= 1.5)) {
    return {
      duration,
      size,
      vbrKbps,
      fps,
      nbFrames,
      hasAudio,
      nFrames: nbFrames,
      avgDiff: 0,
      medianDiff: 0,
      maxDiff: 0,
      frozenFraction: 1,
      nearStaticFraction: 1,
    };
  }

  const ff = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      url,
      "-t",
      "8",
      "-vf",
      "fps=1,scale=32:32,format=gray",
      "-an",
      "-f",
      "rawvideo",
      "-",
    ],
    { timeout: 10_000, maxBuffer: 1024 * 1024 }
  );
  const buf = ff.stdout || Buffer.alloc(0);
  const frameSize = 32 * 32;
  const nFrames = Math.floor(buf.length / frameSize);
  const diffs = [];
  for (let f = 1; f < nFrames; f++) {
    let sum = 0;
    const offA = (f - 1) * frameSize;
    const offB = f * frameSize;
    for (let i = 0; i < frameSize; i++) {
      sum += Math.abs(buf[offA + i] - buf[offB + i]);
    }
    diffs.push(sum / frameSize);
  }
  const sorted = [...diffs].sort((a, b) => a - b);
  const avgDiff = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 0;
  const medianDiff = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const maxDiff = sorted.length ? sorted[sorted.length - 1] : 0;
  const frozenFraction = diffs.length
    ? diffs.filter((d) => d < 1.8).length / diffs.length
    : 0;
  const nearStaticFraction = diffs.length
    ? diffs.filter((d) => d < 3.0).length / diffs.length
    : 0;

  return {
    duration,
    size,
    vbrKbps,
    fps,
    nbFrames,
    hasAudio,
    nFrames,
    avgDiff,
    medianDiff,
    maxDiff,
    frozenFraction,
    nearStaticFraction,
  };
}

function classifyStaticVideo(row, m) {
  if (m.error) return null;

  // Safety guard against false positives on real talking-head / active UGC
  if (
    row.has_transcript === true &&
    m.fps >= 15 &&
    m.avgDiff >= 1.2 &&
    m.frozenFraction < 0.85
  ) {
    return null;
  }

  // Rule 1: Low-FPS / Slideshow
  if ((m.fps > 0 && m.fps <= 6) || (m.nbFrames > 0 && m.nbFrames <= 15 && m.duration >= 1.5)) {
    return "rule1_low_fps";
  }

  // Rule 2: Zero/Near-Zero Motion Still Frame
  if (m.nFrames >= 2 && m.medianDiff < 1.2 && m.avgDiff < 2.2) {
    return "rule2_still_frame";
  }

  // Rule 3: Mostly Frozen Graphic / Static Slideshow
  if (m.nFrames >= 4 && m.frozenFraction >= 0.7 && m.medianDiff < 1.5) {
    if (!row.has_transcript || (m.frozenFraction >= 0.85 && m.avgDiff < 1.2)) {
      return "rule3_mostly_frozen";
    }
  }

  // Rule 4: Tiny Ultra-Short No-Audio Static Loop
  if (
    m.duration > 0 &&
    m.duration <= 3.5 &&
    !m.hasAudio &&
    m.size < 180_000 &&
    m.avgDiff < 4.0
  ) {
    return "rule4_tiny_loop";
  }

  // Rule 5: AI-Confirmed Static Graphic + Low Motion/Bitrate
  const aiStaticRegex =
    /\b(static ad|static graphic|static layout|still image|promotional static|offer promo static|offer sale static|offer promotion static|offer promotion graphic|holiday offer banner|product offer banner|launch offer banner)\b/i;
  if (
    aiStaticRegex.test(`${row.cs || ""} ${row.scene || ""}`) &&
    (m.vbrKbps < 260 || m.frozenFraction >= 0.5 || m.avgDiff < 4.5 || m.duration <= 4.5)
  ) {
    return "rule5_ai_static";
  }

  return null;
}

function pickReplacementImageUrl(row, sizeByKey) {
  const candidates = [row.thumbnail_url, row.fallback_image_url]
    .map((u) => (u || "").trim())
    .filter((u) => u && !isVideoUrl(u) && !u.startsWith("data:,"));

  for (const url of candidates) {
    if (R2_PUBLIC_URL && url.startsWith(R2_PUBLIC_URL)) {
      const key = extractR2Key(url);
      if (sizeByKey.has(key)) return url;
    } else if (url.startsWith("http://") || url.startsWith("https://")) {
      return url;
    }
  }
  return null;
}

async function main() {
  console.log(`Mode: ${APPLY ? "APPLY" : "DRY-RUN"}`);

  const sizeByKey = new Map();
  let token = null;
  do {
    const page = await listR2Page(token);
    for (const item of page.items) {
      sizeByKey.set(item.key, item.size);
    }
    token = page.nextToken;
  } while (token);
  console.log(`Loaded ${sizeByKey.size} R2 objects under ads/`);

  const u = new URL(env.POSTGRES_URL_NON_POOLING);
  u.searchParams.delete("sslmode");
  const client = new Client({
    connectionString: u.toString(),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const beforeRes = await client.query(
    `SELECT media_type, count(*)::int AS cnt FROM adtrack_ads GROUP BY media_type ORDER BY cnt DESC`
  );
  console.log("BEFORE media_type counts:", beforeRes.rows);

  const res = await client.query(`
    SELECT
      id,
      brand_name,
      display_format,
      creative_format,
      has_transcript,
      payload->>'media_url' AS media_url,
      payload->>'thumbnail_url' AS thumbnail_url,
      payload->>'fallback_image_url' AS fallback_image_url,
      ai_analysis->>'content_style' AS cs,
      ai_analysis->>'scene_description' AS scene
    FROM adtrack_ads
    WHERE media_type = 'video' AND is_custom_media IS NOT TRUE
  `);

  const candidates = [];
  for (const r of res.rows) {
    const key = extractR2Key(r.media_url);
    const size = sizeByKey.get(key) ?? 0;
    const textStatic =
      /\b(static|still image|still graphic|slideshow|banner|poster|graphic|flyer|photo)\b/i.test(
        `${r.cs || ""} ${r.scene || ""}`
      );
    if (
      (size < 2_000_000 && !r.has_transcript) ||
      size < 1_200_000 ||
      r.display_format === "DCO" ||
      r.creative_format === "Offer Ad" ||
      textStatic
    ) {
      candidates.push({ ...r, r2Key: key, r2Size: size });
    }
  }

  console.log(
    `Total media_type='video' (non-custom): ${res.rows.length}, audit candidates: ${candidates.length}`
  );

  let idx = 0;
  let probeErrors = 0;
  const matched = [];
  const ruleCounts = {};
  const skippedNoThumb = [];

  async function worker() {
    while (idx < candidates.length) {
      const i = idx++;
      const row = candidates[i];
      if (!row.r2Key || !sizeByKey.has(row.r2Key)) {
        probeErrors++;
        continue;
      }
      const presigned = createPresignedR2GetUrl(row.r2Key, 600);
      const metrics = probeVideoMotion(presigned);
      if (metrics.error) {
        probeErrors++;
        continue;
      }
      const rule = classifyStaticVideo(row, metrics);
      if (rule) {
        const replacementUrl = pickReplacementImageUrl(row, sizeByKey);
        ruleCounts[rule] = (ruleCounts[rule] || 0) + 1;
        if (replacementUrl) {
          matched.push({ row, metrics, rule, replacementUrl });
        } else {
          skippedNoThumb.push({ id: row.id, brand: row.brand_name, rule });
        }
      }
      if ((i + 1) % 100 === 0) {
        console.log(`Probed ${i + 1}/${candidates.length} candidates... matched=${matched.length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: 28 }, worker));

  const byBrand = {};
  for (const m of matched) {
    byBrand[m.row.brand_name] = (byBrand[m.row.brand_name] || 0) + 1;
  }
  const topBrands = Object.entries(byBrand)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);

  console.log("\n=== AUDIT SUMMARY ===");
  console.log({
    candidatesAudited: candidates.length,
    probeErrors,
    matchedWithValidThumb: matched.length,
    skippedNoValidThumb: skippedNoThumb.length,
    ruleCounts,
  });
  console.log("Top brands matched:", topBrands);
  console.log("\n=== SAMPLE 20 MATCHED ADS ===");
  for (const item of matched.slice(0, 20)) {
    const { row, metrics, rule } = item;
    console.log(
      JSON.stringify({
        id: row.id,
        brand: row.brand_name,
        rule,
        df: row.display_format,
        cf: row.creative_format,
        tx: row.has_transcript,
        kb: Math.round(metrics.size / 1024),
        dur: Number(metrics.duration.toFixed(1)),
        fps: Number(metrics.fps.toFixed(1)),
        avgDiff: Number(metrics.avgDiff.toFixed(2)),
        medDiff: Number(metrics.medianDiff.toFixed(2)),
        frozenPct: Math.round(metrics.frozenFraction * 100),
        cs: row.cs,
        scene: (row.scene || "").slice(0, 100),
      })
    );
  }

  if (APPLY && matched.length > 0) {
    console.log(`\nApplying DB updates for ${matched.length} ads...`);
    const BATCH = 50;
    for (let start = 0; start < matched.length; start += BATCH) {
      const slice = matched.slice(start, start + BATCH);
      await client.query("BEGIN");
      try {
        for (const item of slice) {
          const { row, replacementUrl } = item;
          const shouldSetStaticCf =
            !row.creative_format ||
            row.creative_format === "Product Demo" ||
            row.creative_format === "UGC";
          await client.query(
            `
            UPDATE adtrack_ads
            SET
              media_type = 'image',
              display_format = CASE WHEN display_format = 'VIDEO' THEN 'IMAGE' ELSE display_format END,
              creative_format = CASE WHEN $3 THEN 'Static Image' ELSE creative_format END,
              ai_analysis = CASE
                WHEN $3 AND ai_analysis IS NOT NULL THEN jsonb_set(ai_analysis, '{creative_format}', '"Static Image"'::jsonb)
                ELSE ai_analysis
              END,
              payload = payload || jsonb_build_object(
                'media_type', 'image',
                'media_url', $2::text,
                'original_mp4_url', payload->>'media_url',
                'display_format', CASE WHEN payload->>'display_format' = 'VIDEO' THEN 'IMAGE' ELSE payload->>'display_format' END
              )
            WHERE id = $1
            `,
            [row.id, replacementUrl, shouldSetStaticCf]
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    const afterRes = await client.query(
      `SELECT media_type, count(*)::int AS cnt FROM adtrack_ads GROUP BY media_type ORDER BY cnt DESC`
    );
    console.log("AFTER media_type counts:", afterRes.rows);
  }

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
