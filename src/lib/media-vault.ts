import crypto from "node:crypto";
import dns from "node:dns";
import https from "node:https";
import type { Ad } from "./types";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // ignore in runtimes without setDefaultResultOrder
}

/**
 * Foreplay-style Permanent Media Vault.
 *
 * Dual-backend permanent media storage:
 *  1. Cloudflare R2 (preferred for large video libraries: 10 GB free + $0 unlimited egress!)
 *     Activated automatically when R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 *     R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, and R2_PUBLIC_URL are set.
 *  2. Supabase Storage (`ad-media` bucket) automatic fallback when R2 is not configured.
 */

export function isR2Configured(): boolean {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME &&
      process.env.R2_PUBLIC_URL
  );
}

export function isPermanentMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  const r2Base = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
  if (r2Base && url.startsWith(r2Base)) return true;
  if (
    url.includes(".r2.dev/") ||
    url.includes("media.tryflake.com/") ||
    url.includes("supabase.co/storage/v1/object/public/")
  ) {
    return true;
  }
  return false;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function uploadToR2(
  objectKey: string,
  body: Buffer,
  contentType: string
): Promise<string | null> {
  const accountId = process.env.R2_ACCOUNT_ID!;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID!;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY!;
  const bucket = process.env.R2_BUCKET_NAME!;
  const publicBase = process.env.R2_PUBLIC_URL!.replace(/\/+$/, "");

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const encodedKey = objectKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const canonicalUri = `/${bucket}/${encodedKey}`;
  const endpoint = `https://${host}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";

  const payloadHash = sha256Hex(body);
  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    "PUT",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(endpoint, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    },
    body: new Uint8Array(body),
  });

  if (!res.ok) return null;
  return `${publicBase}/${encodedKey}`;
}

async function uploadToSupabaseStorage(
  objectKey: string,
  body: Buffer,
  contentType: string
): Promise<string | null> {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    "";
  if (!url || !serviceKey) return null;

  const res = await fetch(`${url}/storage/v1/object/ad-media/${objectKey}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      "Content-Type": contentType,
      "Cache-Control": "31536000",
      "x-upsert": "true",
    },
    body: new Uint8Array(body),
  });

  if (!res.ok) return null;
  return `${url}/storage/v1/object/public/ad-media/${objectKey}`;
}

export async function uploadPermanentBuffer(
  objectKey: string,
  body: Buffer,
  contentType: string
): Promise<string | null> {
  if (isR2Configured()) {
    return uploadToR2(objectKey, body, contentType);
  }
  return uploadToSupabaseStorage(objectKey, body, contentType);
}

function fetchBufferViaIpv4Https(
  remoteUrl: string,
  maxBytes: number,
  fallbackContentType: string,
  redirectsLeft = 3
): Promise<{ buf: Buffer; contentType: string } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: { buf: Buffer; contentType: string } | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    try {
      const req = https.get(
        remoteUrl,
        {
          family: 4,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          },
        },
        (res) => {
          const status = res.statusCode || 0;
          if (
            status >= 300 &&
            status < 400 &&
            res.headers.location &&
            redirectsLeft > 0
          ) {
            res.resume();
            try {
              const nextUrl = new URL(res.headers.location, remoteUrl).toString();
              fetchBufferViaIpv4Https(
                nextUrl,
                maxBytes,
                fallbackContentType,
                redirectsLeft - 1
              ).then(done);
            } catch {
              done(null);
            }
            return;
          }

          if (status < 200 || status >= 300) {
            res.resume();
            done(null);
            return;
          }

          const len = Number(res.headers["content-length"] || 0);
          if (len > maxBytes) {
            res.resume();
            done(null);
            return;
          }

          const chunks: Buffer[] = [];
          let total = 0;
          res.on("data", (chunk: Buffer) => {
            total += chunk.length;
            if (total > maxBytes) {
              res.destroy();
              done(null);
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => {
            if (total < 300) {
              done(null);
              return;
            }
            const rawCt = String(
              res.headers["content-type"] || fallbackContentType
            )
              .split(";")[0]
              .trim();
            done({ buf: Buffer.concat(chunks), contentType: rawCt });
          });
          res.on("error", () => done(null));
        }
      );

      req.on("error", () => done(null));
      req.setTimeout(22_000, () => {
        req.destroy();
        done(null);
      });
    } catch {
      done(null);
    }
  });
}

type DetectedMediaKind = "video" | "image" | "audio" | "invalid";

function detectMediaKind(
  buf: Buffer,
  contentType: string
): { kind: DetectedMediaKind; ext: string; mime: string } {
  if (buf.length < 300) {
    return { kind: "invalid", ext: "", mime: "" };
  }

  const ct = (contentType || "").toLowerCase().split(";")[0].trim();
  const headAscii = buf.subarray(0, 64).toString("utf8").trimStart().toLowerCase();
  if (
    headAscii.startsWith("<!doctype") ||
    headAscii.startsWith("<html") ||
    headAscii.startsWith("<xml") ||
    headAscii.startsWith("{") ||
    ct.startsWith("text/") ||
    ct === "application/json" ||
    ct === "application/xml"
  ) {
    return { kind: "invalid", ext: "", mime: "" };
  }

  // MP4 / MOV container ('ftyp' at byte 4)
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (ct.startsWith("audio/") || brand === "m4a ") {
      return { kind: "audio", ext: ".m4a", mime: "audio/mp4" };
    }
    if (brand === "qt  ") {
      return { kind: "video", ext: ".mov", mime: "video/quicktime" };
    }
    return { kind: "video", ext: ".mp4", mime: "video/mp4" };
  }

  // WebM / EBML
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { kind: "video", ext: ".webm", mime: "video/webm" };
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: "image", ext: ".jpg", mime: "image/jpeg" };
  }

  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { kind: "image", ext: ".png", mime: "image/png" };
  }

  // WebP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { kind: "image", ext: ".webp", mime: "image/webp" };
  }

  // GIF
  if (
    buf.subarray(0, 4).toString("ascii") === "GIF8"
  ) {
    return { kind: "image", ext: ".gif", mime: "image/gif" };
  }

  if (ct.startsWith("video/")) {
    const ext = ct.includes("webm") ? ".webm" : ct.includes("quicktime") ? ".mov" : ".mp4";
    return { kind: "video", ext, mime: ct };
  }
  if (ct.startsWith("audio/")) {
    return { kind: "audio", ext: ".m4a", mime: ct };
  }
  if (ct.startsWith("image/")) {
    const ext = ct.includes("png") ? ".png" : ct.includes("webp") ? ".webp" : ct.includes("gif") ? ".gif" : ".jpg";
    return { kind: "image", ext, mime: ct };
  }

  return { kind: "invalid", ext: "", mime: "" };
}

async function downloadAndArchiveWithKind(
  remoteUrl: string,
  objectKey: string,
  fallbackContentType: string,
  maxBytes = 48 * 1024 * 1024
): Promise<{ url: string; kind: "video" | "image" | "audio" } | null> {
  if (!remoteUrl || !remoteUrl.startsWith("http")) return null;
  if (isPermanentMediaUrl(remoteUrl)) {
    const kind: "video" | "image" | "audio" = /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(
      remoteUrl
    )
      ? "video"
      : /\.(m4a|mp3|aac)(\?|#|$)/i.test(remoteUrl)
        ? "audio"
        : "image";
    return { url: remoteUrl, kind };
  }

  let buf: Buffer | null = null;
  let rawCt = fallbackContentType;
  const preferIpv4First =
    remoteUrl.startsWith("https://") && /\.fbcdn\.net\//i.test(remoteUrl);

  if (preferIpv4First) {
    const ipv4Res = await fetchBufferViaIpv4Https(
      remoteUrl,
      maxBytes,
      fallbackContentType
    );
    if (ipv4Res) {
      buf = ipv4Res.buf;
      rawCt = ipv4Res.contentType;
    }
  }

  if (!buf) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      const res = await fetch(remoteUrl, {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        const len = Number(res.headers.get("content-length") || 0);
        if (len <= maxBytes) {
          const ab = await res.arrayBuffer();
          if (ab.byteLength >= 300 && ab.byteLength <= maxBytes) {
            buf = Buffer.from(ab);
            rawCt = (res.headers.get("content-type") || fallbackContentType)
              .split(";")[0]
              .trim();
          }
        }
      }
    } catch {
      // Fall through to IPv4 https fallback (fixes undici IPv6 timeout on regional fbcdn hosts)
    }
  }

  if (!buf && !preferIpv4First && remoteUrl.startsWith("https://")) {
    const ipv4Res = await fetchBufferViaIpv4Https(
      remoteUrl,
      maxBytes,
      fallbackContentType
    );
    if (ipv4Res) {
      buf = ipv4Res.buf;
      rawCt = ipv4Res.contentType;
    }
  }

  if (!buf) return null;

  const detected = detectMediaKind(buf, rawCt);
  if (detected.kind === "invalid") return null;

  try {
    const strippedKey = objectKey.replace(/\.[a-z0-9]{2,5}$/i, "");
    const finalKey = `${strippedKey}${detected.ext}`;

    const uploaded = await uploadPermanentBuffer(finalKey, buf, detected.mime);
    if (!uploaded) return null;
    return { url: uploaded, kind: detected.kind };
  } catch {
    return null;
  }
}

async function downloadAndArchive(
  remoteUrl: string,
  objectKey: string,
  fallbackContentType: string,
  maxBytes = 48 * 1024 * 1024
): Promise<string | null> {
  const res = await downloadAndArchiveWithKind(
    remoteUrl,
    objectKey,
    fallbackContentType,
    maxBytes
  );
  return res?.url ?? null;
}

/**
 * Permanently mirrors an Ad's media_url, thumbnail_url, and optional audio_url
 * into our own permanent vault (Cloudflare R2 or Supabase Storage) so Meta CDN
 * expiry or deleted ads NEVER break the creative.
 */
export async function archiveAdMedia(
  ad: Ad,
  opts?: { includeVideo?: boolean }
): Promise<{ ad: Ad; archived: boolean; backend: "r2" | "supabase" }> {
  const includeVideo = opts?.includeVideo ?? true;
  const safeId = ad.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
  const isVideo = ad.media_type === "video";

  const needMedia =
    Boolean(ad.media_url) &&
    !isPermanentMediaUrl(ad.media_url) &&
    (!isVideo || includeVideo);

  const needThumb =
    Boolean(ad.thumbnail_url) &&
    ad.thumbnail_url !== ad.media_url &&
    !isPermanentMediaUrl(ad.thumbnail_url);

  const needAudio =
    Boolean(ad.audio_url) && !isPermanentMediaUrl(ad.audio_url);

  const needCarouselCards =
    Array.isArray(ad.carousel_cards) &&
    ad.carousel_cards.some(
      (c) =>
        (c.media_url &&
          !isPermanentMediaUrl(c.media_url) &&
          (c.media_type !== "video" || includeVideo)) ||
        (c.thumbnail_url && !isPermanentMediaUrl(c.thumbnail_url))
    );

  const needVersions =
    Array.isArray(ad.ad_versions) &&
    ad.ad_versions.some(
      (v) =>
        (v.media_url &&
          !isPermanentMediaUrl(v.media_url) &&
          (v.media_type !== "video" || includeVideo)) ||
        (v.thumbnail_url && !isPermanentMediaUrl(v.thumbnail_url))
    );

  if (!needMedia && !needThumb && !needAudio && !needCarouselCards && !needVersions) {
    return {
      ad,
      archived: false,
      backend: isR2Configured() ? "r2" : "supabase",
    };
  }

  const [newMediaRes, newThumbRes, newAudio, newCarouselCards, newAdVersions] =
    await Promise.all([
      needMedia
        ? downloadAndArchiveWithKind(
            ad.media_url,
            `ads/${safeId}${isVideo ? ".mp4" : ""}`,
            isVideo ? "video/mp4" : "image/jpeg"
          )
        : Promise.resolve(null),
      needThumb
        ? downloadAndArchiveWithKind(
            ad.thumbnail_url,
            `ads/${safeId}-thumb.jpg`,
            "image/jpeg"
          )
        : Promise.resolve(null),
      needAudio
        ? downloadAndArchive(
            ad.audio_url!,
            `ads/${safeId}-audio.m4a`,
            "audio/mp4"
          )
        : Promise.resolve(null),
      needCarouselCards && ad.carousel_cards
        ? Promise.all(
            ad.carousel_cards.map(async (card, idx) => {
              const isCardVid = card.media_type === "video";
              const [mRes, tRes] = await Promise.all([
                !isPermanentMediaUrl(card.media_url) && (!isCardVid || includeVideo)
                  ? downloadAndArchiveWithKind(
                      card.media_url,
                      `carousel/${safeId}/slide-${idx}${isCardVid ? "-vid.mp4" : ""}`,
                      isCardVid ? "video/mp4" : "image/jpeg"
                    )
                  : Promise.resolve(null),
                card.thumbnail_url &&
                card.thumbnail_url !== card.media_url &&
                !isPermanentMediaUrl(card.thumbnail_url)
                  ? downloadAndArchiveWithKind(
                      card.thumbnail_url,
                      `carousel/${safeId}/slide-${idx}-thumb.jpg`,
                      "image/jpeg"
                    )
                  : Promise.resolve(null),
              ]);
              const mUrl =
                mRes && !(isCardVid && mRes.kind === "image") ? mRes.url : null;
              const resolvedCardType =
                mRes?.kind === "video" ? ("video" as const) : card.media_type;
              const tUrl = tRes?.kind === "image" ? tRes.url : null;
              return {
                ...card,
                media_type: resolvedCardType,
                media_url: mUrl || card.media_url,
                thumbnail_url:
                  tUrl ||
                  (resolvedCardType !== "video" && mUrl ? mUrl : card.thumbnail_url),
              };
            })
          )
        : Promise.resolve(null),
      needVersions && ad.ad_versions
        ? Promise.all(
            ad.ad_versions.map(async (ver, idx) => {
              const isVerVid = ver.media_type === "video";
              const [mRes, tRes] = await Promise.all([
                ver.media_url &&
                !isPermanentMediaUrl(ver.media_url) &&
                (!isVerVid || includeVideo)
                  ? downloadAndArchiveWithKind(
                      ver.media_url,
                      `versions/${safeId}/v-${idx}${isVerVid ? "-vid.mp4" : ""}`,
                      isVerVid ? "video/mp4" : "image/jpeg"
                    )
                  : Promise.resolve(null),
                ver.thumbnail_url &&
                ver.thumbnail_url !== ver.media_url &&
                !isPermanentMediaUrl(ver.thumbnail_url)
                  ? downloadAndArchiveWithKind(
                      ver.thumbnail_url,
                      `versions/${safeId}/v-${idx}-thumb.jpg`,
                      "image/jpeg"
                    )
                  : Promise.resolve(null),
              ]);
              const mUrl =
                mRes && !(isVerVid && mRes.kind === "image") ? mRes.url : null;
              const resolvedVerType =
                mRes?.kind === "video" ? ("video" as const) : ver.media_type;
              const tUrl = tRes?.kind === "image" ? tRes.url : null;
              return {
                ...ver,
                media_type: resolvedVerType,
                media_url: mUrl || ver.media_url,
                thumbnail_url:
                  tUrl ||
                  (resolvedVerType !== "video" && mUrl ? mUrl : ver.thumbnail_url),
              };
            })
          )
        : Promise.resolve(null),
    ]);

  // Never downgrade a video URL to an image URL silently
  const safeNewMedia =
    newMediaRes && !(isVideo && newMediaRes.kind === "image")
      ? newMediaRes
      : null;
  const resolvedMediaType =
    ad.media_type !== "carousel" && safeNewMedia?.kind === "video"
      ? "video"
      : ad.media_type;
  const resolvedDisplayFormat =
    resolvedMediaType === "video"
      ? ad.display_format === "DCO"
        ? "DCO"
        : "VIDEO"
      : ad.display_format;
  const newThumb = newThumbRes?.kind === "image" ? newThumbRes.url : null;

  const updated: Ad = {
    ...ad,
    media_type: resolvedMediaType,
    display_format: resolvedDisplayFormat,
    media_url: safeNewMedia?.url || ad.media_url,
    thumbnail_url:
      newThumb ||
      (resolvedMediaType !== "video" && safeNewMedia?.url
        ? safeNewMedia.url
        : ad.thumbnail_url),
    fallback_image_url:
      newThumb ||
      (resolvedMediaType !== "video" && safeNewMedia?.url
        ? safeNewMedia.url
        : ad.fallback_image_url),
    audio_url: newAudio || ad.audio_url,
    carousel_cards: newCarouselCards || ad.carousel_cards,
    ad_versions: newAdVersions || ad.ad_versions,
  };

  return {
    ad: updated,
    archived: Boolean(
      safeNewMedia || newThumb || newAudio || newCarouselCards || newAdVersions
    ),
    backend: isR2Configured() ? "r2" : "supabase",
  };
}
