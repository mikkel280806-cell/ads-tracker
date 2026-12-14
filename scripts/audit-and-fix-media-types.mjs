#!/usr/bin/env node
/**
 * Full-database media audit and repair for adtrack_ads.
 *
 * Direction A: Audits all media_type='image' rows for videos wrongly marked as
 *              images (via original_mp4_url, matching R2 .mp4 keys, has_transcript)
 *              and expired fbcdn URLs, restoring real videos and generating R2 posters.
 * Direction B: Audits 100% of media_type='video' rows (no size cutoff) via async
 *              ffprobe + ffmpeg frame-diff analysis, reclassifying confirmed static-image
 *              .mp4 wrappers to media_type='image' with valid R2 posters.
 * Direction C: Ensures media_type === payload->>'media_type', is_carousel consistency,
 *              and no extension/media_type mismatches.
 *
 * Usage:
 *   NODE_PATH="/Users/mikkel/.npm/_npx/864e7785ecba5ce2/node_modules" node scripts/audit-and-fix-media-types.mjs --dry-run
 *   NODE_PATH="/Users/mikkel/.npm/_npx/864e7785ecba5ce2/node_modules" node scripts/audit-and-fix-media-types.mjs --apply
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const MEDIA_CDN_BASE = "https://media.tryflake.com";
const WORKER_CONCURRENCY = 24;
const PROCESS_TIMEOUT_MS = 12_000;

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

async function putR2Object(key, buffer, contentType = "image/jpeg") {
  const host = `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const canonicalUri = `/${R2_BUCKET_NAME}/${encodeR2Path(key)}`;
  const payloadHash = sha256(buffer);
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
  const canonicalReq = `PUT\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const strToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalReq)}`;
  const kSigning = hmac(
    hmac(hmac(hmac("AWS4" + R2_SECRET_ACCESS_KEY, dateStamp), "auto"), "s3"),
    "aws4_request"
  );
  const sig = crypto.createHmac("sha256", kSigning).update(strToSign).digest("hex");
  const resp = await fetch(`https://${host}${canonicalUri}`, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${R2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`,
    },
    body: buffer,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`R2 PUT failed (${resp.status}) for ${key}: ${errText.slice(0, 150)}`);
  }
  return `${MEDIA_CDN_BASE}/${key}`;
}

function extractR2Key(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (!host.endsWith(".r2.dev") && host !== "media.tryflake.com") return "";
    return decodeURIComponent(u.pathname.replace(/^\/+/, ""));
  } catch {
    return "";
  }
}

function isR2OrCdnUrl(url) {
  return /^https?:\/\/([^/]+\.r2\.dev|media\.tryflake\.com)\//i.test((url || "").trim());
}

function toCdnUrl(key) {
  return `${MEDIA_CDN_BASE}/${key}`;
}

function isVideoUrl(url) {
  return /\.(mp4|webm|mov|m4v|m3u8)(\?|#|$)/i.test((url || "").trim());
}

function isImageUrl(url) {
  return /\.(jpg|jpeg|png|webp|gif|avif)(\?|#|$)/i.test((url || "").trim());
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

function runProcess(cmd, args, timeoutMs = PROCESS_TIMEOUT_MS, maxBuffer = 2 * 1024 * 1024) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdoutChunks = [];
    const stderrChunks = [];
    let totalBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        proc.kill("SIGKILL");
        resolve({ status: -1, stdout: Buffer.alloc(0), stderr: "timeout" });
      }
    }, timeoutMs);

    proc.stdout.on("data", (chunk) => {
      if (totalBytes < maxBuffer) {
        stdoutChunks.push(chunk);
        totalBytes += chunk.length;
      }
    });
    proc.stderr.on("data", (chunk) => {
      if (stderrChunks.length < 16) stderrChunks.push(chunk);
    });
    proc.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ status: -1, stdout: Buffer.alloc(0), stderr: err.message });
      }
    });
    proc.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          status: code ?? -1,
          stdout: Buffer.concat(stdoutChunks),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
        });
      }
    });
  });
}

async function probeVideoWithUrl(url) {
  const probe = await runProcess("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration,size,bit_rate:stream=codec_type,bit_rate,nb_frames,r_frame_rate,width,height",
    "-of",
    "json",
    url,
  ]);
  if (probe.status !== 0 || probe.stdout.length === 0) {
    return { error: (probe.stderr || "ffprobe failed").slice(0, 120) };
  }
  let meta;
  try {
    meta = JSON.parse(probe.stdout.toString("utf8"));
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

  const ff = await runProcess("ffmpeg", [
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
  ]);
  if (ff.status !== 0 && ff.stdout.length === 0) {
    return { error: (ff.stderr || "ffmpeg failed").slice(0, 120) };
  }
  const buf = ff.stdout;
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
  };
}

async function probeR2Key(r2Key) {
  const cdnUrl = toCdnUrl(r2Key);
  const first = await probeVideoWithUrl(cdnUrl);
  if (!first.error) return { metrics: first, sourceUrl: cdnUrl };
  const presigned = createPresignedR2GetUrl(r2Key, 600);
  const second = await probeVideoWithUrl(presigned);
  return { metrics: second, sourceUrl: presigned };
}

async function extractPosterJpeg(videoUrl) {
  const tryExtract = async (seekSec) =>
    runProcess("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      String(seekSec),
      "-i",
      videoUrl,
      "-vframes",
      "1",
      "-q:v",
      "3",
      "-f",
      "image2pipe",
      "-vcodec",
      "mjpeg",
      "-",
    ]);

  let res = await tryExtract(0.5);
  if (res.status !== 0 || res.stdout.length < 500) {
    res = await tryExtract(0);
  }
  if (res.status !== 0 || res.stdout.length < 500) {
    throw new Error(`ffmpeg poster extraction failed: ${res.stderr.slice(0, 120)}`);
  }
  return res.stdout;
}

function isRealMovingVideo(m) {
  if (!m || m.error) return false;
  return (
    m.nFrames >= 2 &&
    (m.medianDiff >= 2.2 || m.avgDiff >= 3.0 || m.maxDiff >= 10.0) &&
    m.frozenFraction < 0.85
  );
}

function classifyStaticVideo(row, m) {
  if (m.error) return null;

  // Safety guard against false positives on real talking-head / active UGC
  if (
    row.has_transcript === true &&
    m.fps >= 15 &&
    m.avgDiff >= 1.5 &&
    m.maxDiff >= 6.0 &&
    m.frozenFraction < 0.85
  ) {
    return null;
  }

  // Rule 1: Single/Zero-Motion Still Frame
  if (
    (m.nFrames <= 1 && m.duration >= 0.5) ||
    (m.nFrames >= 2 && m.medianDiff < 1.0 && m.avgDiff < 1.8 && m.maxDiff < 5.0)
  ) {
    return "rule1_still_frame";
  }

  // Rule 2: Frozen Static Graphic w/ Music or Minor Shimmer
  if (
    m.nFrames >= 4 &&
    m.frozenFraction >= 0.82 &&
    m.medianDiff < 1.2 &&
    m.maxDiff < 7.0 &&
    (!row.has_transcript || m.maxDiff < 2.5)
  ) {
    return "rule2_frozen_graphic";
  }

  // Rule 3: Low-FPS Static Card
  if (m.fps > 0 && m.fps <= 2.5 && m.maxDiff < 3.0) {
    return "rule3_low_fps_static";
  }

  // Rule 4: Tiny Silent Static Loop
  if (
    m.duration > 0 &&
    m.duration <= 3.5 &&
    !m.hasAudio &&
    m.size < 180_000 &&
    m.avgDiff < 2.2 &&
    m.maxDiff < 5.5
  ) {
    return "rule4_tiny_loop";
  }

  // Rule 5: AI-Confirmed Static Banner/Graphic + Low Motion
  const aiStaticRegex =
    /\b(static ad|static graphic|static layout|still image|offer banner|holiday offer banner|product offer banner|poster|flyer)\b/i;
  if (
    aiStaticRegex.test(`${row.cs || ""} ${row.scene || ""}`) &&
    m.medianDiff < 1.8 &&
    m.avgDiff < 2.8 &&
    m.maxDiff < 9.0 &&
    !row.has_transcript
  ) {
    return "rule5_ai_static_banner";
  }

  return null;
}

function getNumericAdId(row) {
  const raw = row.external_ad_id || (row.id || "").replace(/^meta-/, "");
  return raw.match(/\d{12,20}/)?.[0] || null;
}

function pickBestR2Mp4Key(row, r2SizeByKey, r2Mp4ByNumId) {
  const origKey = extractR2Key(row.original_mp4_url);
  if (origKey && isVideoUrl(origKey) && r2SizeByKey.has(origKey)) {
    return origKey;
  }
  const mediaKey = extractR2Key(row.media_url);
  if (mediaKey && isVideoUrl(mediaKey) && r2SizeByKey.has(mediaKey)) {
    return mediaKey;
  }
  const numId = getNumericAdId(row);
  if (!numId) return null;
  const list = r2Mp4ByNumId.get(numId);
  if (!list || list.length === 0) return null;
  const sorted = [...list].sort((a, b) => {
    const score = (k) => {
      if (/-vid-/i.test(k) && !/-c\d+-/i.test(k)) return 0;
      if (/^ads\/meta-\d+\.mp4$/i.test(k)) return 1;
      if (/-c0-vid-/i.test(k)) return 2;
      return 3;
    };
    return score(a.key) - score(b.key) || b.size - a.size;
  });
  return sorted[0].key;
}

function pickValidR2ImageUrl(row, r2SizeByKey, r2ImgByNumId) {
  const directCandidates = [row.thumbnail_url, row.fallback_image_url, row.media_url]
    .map((u) => (u || "").trim())
    .filter((u) => u && !isVideoUrl(u) && !u.startsWith("data:,"));

  for (const url of directCandidates) {
    const key = extractR2Key(url);
    if (key && r2SizeByKey.has(key)) {
      return toCdnUrl(key);
    }
  }

  const numId = getNumericAdId(row);
  if (numId) {
    const imgs = r2ImgByNumId.get(numId);
    if (imgs && imgs.length > 0) {
      const sorted = [...imgs].sort((a, b) => {
        const score = (k) => {
          if (/-img-/i.test(k) && !/-c\d+-/i.test(k)) return 0;
          if (/-thumb\./i.test(k)) return 1;
          if (/-c0-img-/i.test(k)) return 2;
          return 3;
        };
        return score(a.key) - score(b.key) || b.size - a.size;
      });
      return toCdnUrl(sorted[0].key);
    }
  }
  return null;
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (idx < items.length) {
        const current = items[idx++];
        await fn(current, idx);
      }
    })
  );
}

async function main() {
  console.log(`Mode: ${APPLY ? "APPLY" : "DRY-RUN"}`);

  const r2SizeByKey = new Map();
  const r2Mp4ByNumId = new Map();
  const r2ImgByNumId = new Map();

  let token = null;
  do {
    const page = await listR2Page(token);
    for (const item of page.items) {
      r2SizeByKey.set(item.key, item.size);
      const ids = item.key.match(/\d{12,20}/g) || [];
      for (const numId of ids) {
        if (isVideoUrl(item.key)) {
          if (!r2Mp4ByNumId.has(numId)) r2Mp4ByNumId.set(numId, []);
          r2Mp4ByNumId.get(numId).push(item);
        } else if (isImageUrl(item.key)) {
          if (!r2ImgByNumId.has(numId)) r2ImgByNumId.set(numId, []);
          r2ImgByNumId.get(numId).push(item);
        }
      }
    }
    token = page.nextToken;
  } while (token);
  console.log(`Loaded ${r2SizeByKey.size} R2 objects under ads/`);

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

  const allRes = await client.query(`
    SELECT
      id,
      external_ad_id,
      brand_name,
      media_type,
      display_format,
      creative_format,
      has_transcript,
      is_custom_media,
      is_carousel,
      payload->>'media_type' AS payload_media_type,
      payload->>'media_url' AS media_url,
      payload->>'thumbnail_url' AS thumbnail_url,
      payload->>'fallback_image_url' AS fallback_image_url,
      payload->>'original_mp4_url' AS original_mp4_url,
      ai_analysis->>'content_style' AS cs,
      ai_analysis->>'scene_description' AS scene
    FROM adtrack_ads
  `);

  const allRows = allRes.rows;
  console.log(`Total adtrack_ads rows: ${allRows.length}`);

  // =========================================================================
  // DIRECTION A: Audit ALL media_type='image' rows
  // =========================================================================
  const imageRows = allRows.filter((r) => r.media_type === "image");
  const dirACandidates = [];
  const brokenImageRows = [];

  for (const r of imageRows) {
    const mp4Key = pickBestR2Mp4Key(r, r2SizeByKey, r2Mp4ByNumId);
    const hasVideoSignal =
      Boolean(r.original_mp4_url) ||
      Boolean(mp4Key) ||
      r.has_transcript === true ||
      isVideoUrl(r.media_url);

    if (mp4Key && hasVideoSignal) {
      dirACandidates.push({ row: r, mp4Key });
    } else if (!isR2OrCdnUrl(r.media_url) || !isR2OrCdnUrl(r.thumbnail_url)) {
      brokenImageRows.push({ row: r, mp4Key });
    }
  }

  console.log(
    `Direction A: ${imageRows.length} image rows, ${dirACandidates.length} with R2 .mp4 to probe, ${brokenImageRows.length} non-R2 image rows`
  );

  const restoredVideos = [];
  const dirAProbeErrors = [];
  const dirAStillStaticNonR2 = [];

  await runPool(dirACandidates, WORKER_CONCURRENCY, async ({ row, mp4Key }) => {
    const { metrics, sourceUrl } = await probeR2Key(mp4Key);
    if (metrics.error) {
      dirAProbeErrors.push({ id: row.id, brand: row.brand_name, mp4Key, err: metrics.error });
      return;
    }
    if (isRealMovingVideo(metrics)) {
      const existingPoster = pickValidR2ImageUrl(row, r2SizeByKey, r2ImgByNumId);
      restoredVideos.push({
        row,
        mp4Key,
        mp4Url: toCdnUrl(mp4Key),
        posterUrl: existingPoster,
        needsPosterUpload: !existingPoster,
        sourceUrl,
        metrics,
      });
    } else if (!isR2OrCdnUrl(row.media_url) || !isR2OrCdnUrl(row.thumbnail_url)) {
      dirAStillStaticNonR2.push({ row, mp4Key, sourceUrl });
    }
  });

  // Also check brokenImageRows (no R2 mp4 match, or fbcdn-only)
  const imageUrlFixes = [];
  const unrecoverableBrokenImages = [];

  for (const item of [...brokenImageRows, ...dirAStillStaticNonR2]) {
    const { row, mp4Key } = item;
    const validR2Img = pickValidR2ImageUrl(row, r2SizeByKey, r2ImgByNumId);
    if (validR2Img) {
      imageUrlFixes.push({ row, newImageUrl: validR2Img, needsUpload: false });
    } else if (mp4Key) {
      imageUrlFixes.push({
        row,
        newImageUrl: toCdnUrl(`ads/${row.id}-poster.jpg`),
        posterKey: `ads/${row.id}-poster.jpg`,
        extractFromUrl: toCdnUrl(mp4Key),
        needsUpload: true,
      });
    } else {
      unrecoverableBrokenImages.push({
        id: row.id,
        brand: row.brand_name,
        media_url: (row.media_url || "").slice(0, 70),
      });
    }
  }

  // =========================================================================
  // DIRECTION B: Audit 100% of media_type='video' rows (non-custom)
  // =========================================================================
  const videoRows = allRows.filter(
    (r) => r.media_type === "video" && r.is_custom_media !== true
  );
  console.log(`Direction B: Auditing ALL ${videoRows.length} non-custom video rows...`);

  const nonR2VideoFixes = [];
  const unrecoverableBrokenVideos = [];
  const reclassifiedStaticVideos = [];
  const dirBProbeErrors = [];
  const dirBRuleCounts = {};
  let probedVideoCount = 0;

  await runPool(videoRows, WORKER_CONCURRENCY, async (row) => {
    let r2Key = extractR2Key(row.media_url);
    let fixedMediaUrl = null;

    if (!r2Key || !r2SizeByKey.has(r2Key)) {
      const recoveredKey = pickBestR2Mp4Key(row, r2SizeByKey, r2Mp4ByNumId);
      if (recoveredKey) {
        r2Key = recoveredKey;
        fixedMediaUrl = toCdnUrl(recoveredKey);
      } else {
        const validImg = pickValidR2ImageUrl(row, r2SizeByKey, r2ImgByNumId);
        if (validImg) {
          reclassifiedStaticVideos.push({
            row,
            rule: "missing_mp4_has_r2_image",
            metrics: { duration: 0, fps: 0, avgDiff: 0, medianDiff: 0, maxDiff: 0, frozenFraction: 1, size: 0 },
            imageUrl: validImg,
            needsPosterUpload: false,
          });
        } else {
          unrecoverableBrokenVideos.push({
            id: row.id,
            brand: row.brand_name,
            media_url: (row.media_url || "").slice(0, 70),
          });
        }
        return;
      }
    }

    const { metrics, sourceUrl } = await probeR2Key(r2Key);
    probedVideoCount++;
    if (probedVideoCount % 300 === 0) {
      console.log(
        `  Probed ${probedVideoCount}/${videoRows.length} videos... static=${reclassifiedStaticVideos.length} errors=${dirBProbeErrors.length}`
      );
    }

    if (metrics.error) {
      dirBProbeErrors.push({ id: row.id, brand: row.brand_name, r2Key, err: metrics.error });
      return;
    }

    const rule = classifyStaticVideo(row, metrics);
    if (rule) {
      dirBRuleCounts[rule] = (dirBRuleCounts[rule] || 0) + 1;
      const existingImg = pickValidR2ImageUrl(row, r2SizeByKey, r2ImgByNumId);
      reclassifiedStaticVideos.push({
        row,
        rule,
        metrics,
        imageUrl: existingImg || toCdnUrl(`ads/${row.id}-poster.jpg`),
        posterKey: existingImg ? null : `ads/${row.id}-poster.jpg`,
        extractFromUrl: existingImg ? null : sourceUrl,
        needsPosterUpload: !existingImg,
      });
    } else if (fixedMediaUrl) {
      const existingPoster = pickValidR2ImageUrl(row, r2SizeByKey, r2ImgByNumId);
      nonR2VideoFixes.push({
        row,
        newMediaUrl: fixedMediaUrl,
        posterUrl: existingPoster,
      });
    }
  });

  // =========================================================================
  // DIRECTION C: Consistency checks across all rows
  // =========================================================================
  const consistencyFixes = [];
  for (const r of allRows) {
    const needsTypeSync = (r.payload_media_type || "") !== (r.media_type || "");
    const expectedCarousel = r.media_type === "carousel";
    const needsCarouselSync = Boolean(r.is_carousel) !== expectedCarousel;
    if (needsTypeSync || needsCarouselSync) {
      consistencyFixes.push(r.id);
    }
  }

  // =========================================================================
  // SUMMARY REPORT
  // =========================================================================
  console.log("\n=== FULL AUDIT SUMMARY ===");
  console.log({
    directionA_restoredVideos: restoredVideos.length,
    directionA_restoredNeedPosterUpload: restoredVideos.filter((x) => x.needsPosterUpload).length,
    directionA_imageUrlFixes: imageUrlFixes.length,
    directionA_unrecoverableBrokenImages: unrecoverableBrokenImages.length,
    directionA_probeErrors: dirAProbeErrors.length,
    directionB_videosProbed: probedVideoCount,
    directionB_reclassifiedStatic: reclassifiedStaticVideos.length,
    directionB_staticNeedPosterUpload: reclassifiedStaticVideos.filter((x) => x.needsPosterUpload).length,
    directionB_ruleCounts: dirBRuleCounts,
    directionB_nonR2VideoFixes: nonR2VideoFixes.length,
    directionB_unrecoverableBrokenVideos: unrecoverableBrokenVideos.length,
    directionB_probeErrors: dirBProbeErrors.length,
    directionC_consistencyFixes: consistencyFixes.length,
  });

  if (restoredVideos.length > 0) {
    console.log("\nSample Direction A (Restored to video):");
    console.table(
      restoredVideos.slice(0, 15).map((x) => ({
        id: x.row.id,
        brand: x.row.brand_name,
        cf: x.row.creative_format,
        dur: +x.metrics.duration.toFixed(1),
        fps: +x.metrics.fps.toFixed(1),
        avg: +x.metrics.avgDiff.toFixed(2),
        med: +x.metrics.medianDiff.toFixed(2),
        max: +x.metrics.maxDiff.toFixed(2),
        needPoster: x.needsPosterUpload,
      }))
    );
  }

  if (reclassifiedStaticVideos.length > 0) {
    console.log("\nSample Direction B (Video -> Static Image):");
    console.table(
      reclassifiedStaticVideos.slice(0, 20).map((x) => ({
        id: x.row.id,
        brand: x.row.brand_name,
        rule: x.rule,
        cf: x.row.creative_format,
        tx: x.row.has_transcript,
        dur: +x.metrics.duration.toFixed(1),
        fps: +x.metrics.fps.toFixed(1),
        avg: +x.metrics.avgDiff.toFixed(2),
        med: +x.metrics.medianDiff.toFixed(2),
        max: +x.metrics.maxDiff.toFixed(2),
        needPoster: x.needsPosterUpload,
      }))
    );
  }

  if (unrecoverableBrokenImages.length > 0) {
    console.log("\nUnrecoverable non-R2 images:", unrecoverableBrokenImages.slice(0, 10));
  }
  if (unrecoverableBrokenVideos.length > 0) {
    console.log("\nUnrecoverable non-R2 videos:", unrecoverableBrokenVideos.slice(0, 10));
  }

  if (!APPLY) {
    await client.end();
    return;
  }

  // =========================================================================
  // APPLY UPDATES
  // =========================================================================
  console.log("\nApplying updates to R2 & Postgres...");

  // 1. Upload missing posters to R2 first
  const posterTasks = [
    ...restoredVideos
      .filter((x) => x.needsPosterUpload)
      .map((x) => ({
        key: `ads/${x.row.id}-poster.jpg`,
        fromUrl: x.sourceUrl,
        assign: (url) => {
          x.posterUrl = url;
        },
      })),
    ...imageUrlFixes
      .filter((x) => x.needsUpload)
      .map((x) => ({
        key: x.posterKey,
        fromUrl: x.extractFromUrl,
        assign: (url) => {
          x.newImageUrl = url;
        },
      })),
    ...reclassifiedStaticVideos
      .filter((x) => x.needsPosterUpload)
      .map((x) => ({
        key: x.posterKey,
        fromUrl: x.extractFromUrl,
        assign: (url) => {
          x.imageUrl = url;
        },
      })),
  ];

  let posterUploaded = 0;
  let posterFailed = 0;
  await runPool(posterTasks, 8, async (t) => {
    try {
      const jpgBuf = await extractPosterJpeg(t.fromUrl);
      const uploadedUrl = await putR2Object(t.key, jpgBuf, "image/jpeg");
      t.assign(uploadedUrl);
      posterUploaded++;
    } catch (err) {
      posterFailed++;
      console.warn(`Poster upload failed for ${t.key}:`, err.message);
    }
  });
  console.log(`Poster uploads: ${posterUploaded} succeeded, ${posterFailed} failed.`);

  // 2. Apply Direction A: restore real videos
  if (restoredVideos.length > 0) {
    await client.query("BEGIN");
    try {
      for (const item of restoredVideos) {
        const { row, mp4Url, posterUrl } = item;
        const restoreCf = row.creative_format === "Static Image";
        const newCf = row.has_transcript ? "UGC" : "Product Demo";
        await client.query(
          `
          UPDATE adtrack_ads
          SET
            media_type = 'video',
            display_format = CASE WHEN display_format = 'IMAGE' OR display_format IS NULL THEN 'VIDEO' ELSE display_format END,
            creative_format = CASE WHEN $4 THEN $5 ELSE creative_format END,
            ai_analysis = CASE
              WHEN $4 AND ai_analysis IS NOT NULL THEN jsonb_set(ai_analysis, '{creative_format}', to_jsonb($5::text))
              ELSE ai_analysis
            END,
            payload = (payload - 'original_mp4_url') || jsonb_build_object(
              'media_type', 'video',
              'media_url', $2::text,
              'thumbnail_url', COALESCE(NULLIF($3::text, ''), payload->>'thumbnail_url'),
              'display_format', CASE WHEN payload->>'display_format' = 'IMAGE' OR payload->>'display_format' IS NULL THEN 'VIDEO' ELSE payload->>'display_format' END
            )
          WHERE id = $1
          `,
          [row.id, mp4Url, posterUrl || "", restoreCf, newCf]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
    console.log(`Direction A: restored ${restoredVideos.length} videos.`);
  }

  // 3. Apply Direction A: fix expired image URLs
  const validImageFixes = imageUrlFixes.filter((x) => isR2OrCdnUrl(x.newImageUrl));
  if (validImageFixes.length > 0) {
    await client.query("BEGIN");
    try {
      for (const item of validImageFixes) {
        await client.query(
          `
          UPDATE adtrack_ads
          SET payload = payload || jsonb_build_object(
            'media_url', $2::text,
            'thumbnail_url', $2::text
          )
          WHERE id = $1
          `,
          [item.row.id, item.newImageUrl]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
    console.log(`Direction A: fixed ${validImageFixes.length} expired image URLs.`);
  }

  // 4. Apply Direction B: reclassify static videos to image
  const validStaticReclass = reclassifiedStaticVideos.filter((x) => isR2OrCdnUrl(x.imageUrl));
  if (validStaticReclass.length > 0) {
    const BATCH = 50;
    for (let start = 0; start < validStaticReclass.length; start += BATCH) {
      const slice = validStaticReclass.slice(start, start + BATCH);
      await client.query("BEGIN");
      try {
        for (const item of slice) {
          const { row, imageUrl } = item;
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
                'thumbnail_url', $2::text,
                'original_mp4_url', COALESCE(NULLIF(payload->>'original_mp4_url', ''), payload->>'media_url'),
                'display_format', CASE WHEN payload->>'display_format' = 'VIDEO' THEN 'IMAGE' ELSE payload->>'display_format' END
              )
            WHERE id = $1
            `,
            [row.id, imageUrl, shouldSetStaticCf]
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    console.log(`Direction B: reclassified ${validStaticReclass.length} static videos to image.`);
  }

  // 5. Apply Direction B: fix non-R2 video URLs that had an R2 mp4
  if (nonR2VideoFixes.length > 0) {
    await client.query("BEGIN");
    try {
      for (const item of nonR2VideoFixes) {
        await client.query(
          `
          UPDATE adtrack_ads
          SET payload = payload || jsonb_build_object(
            'media_url', $2::text,
            'thumbnail_url', COALESCE(NULLIF($3::text, ''), payload->>'thumbnail_url')
          )
          WHERE id = $1
          `,
          [item.row.id, item.newMediaUrl, item.posterUrl || ""]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
    console.log(`Direction B: fixed ${nonR2VideoFixes.length} non-R2 video URLs.`);
  }

  // 6. Apply Direction C: global payload/column consistency
  await client.query(`
    UPDATE adtrack_ads
    SET
      is_carousel = (media_type = 'carousel'),
      payload = jsonb_set(payload, '{media_type}', to_jsonb(media_type::text))
    WHERE coalesce(payload->>'media_type', '') <> coalesce(media_type, '')
       OR coalesce(is_carousel, false) <> (media_type = 'carousel')
  `);

  const afterRes = await client.query(
    `SELECT media_type, count(*)::int AS cnt FROM adtrack_ads GROUP BY media_type ORDER BY cnt DESC`
  );
  console.log("AFTER media_type counts:", afterRes.rows);

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
