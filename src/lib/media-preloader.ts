import type { Ad } from "./types";

/**
 * Lightweight Instagram / TikTok-style Predictive Media Preloader.
 *
 * 1. Thumbnails ALWAYS get priority #1 with bounded concurrency so visible images
 *    never starve for HTTP sockets.
 * 2. Videos are warmed via tiny HTTP Range fetches (first 256KB header/moov atom)
 *    during browser idle time — ZERO offscreen <video> hardware decoder churn!
 */
const preloadedImages = new Set<string>();
const imageQueue: string[] = [];
let activeImages = 0;
const MAX_CONCURRENT_IMAGES = 6;

const preloadedVideos = new Set<string>();
const videoQueue: Array<{ url: string; bytes: number; priority: boolean }> = [];
let activeVideos = 0;
const MAX_CONCURRENT_VIDEOS = 4;

const DEFAULT_VIDEO_PREFETCH_BYTES = 262_144; // 256KB for grid cards
const REELS_VIDEO_PREFETCH_BYTES = 393_216; // 384KB: moov atom + opening 1-2s GOP & Cloudflare POP edge warm

interface NetworkConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function isConstrainedNetwork(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as unknown as { connection?: NetworkConnectionLike }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === "slow-2g" || conn.effectiveType === "2g";
}

function scheduleIdle(fn: () => void): void {
  if (typeof window === "undefined") return;
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === "function") {
    ric(fn, { timeout: 600 });
  } else {
    window.setTimeout(fn, 16);
  }
}

function drainImageQueue(): void {
  if (typeof window === "undefined") return;
  while (activeImages < MAX_CONCURRENT_IMAGES && imageQueue.length > 0) {
    const url = imageQueue.shift()!;
    activeImages++;
    const img = new window.Image();
    img.decoding = "async";
    const done = () => {
      activeImages = Math.max(0, activeImages - 1);
      drainImageQueue();
    };
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().catch(() => {}).finally(done);
      } else {
        done();
      }
    };
    img.onerror = done;
    img.src = url;
  }
}

export function preloadImage(url?: string | null, priority = false): void {
  if (typeof window === "undefined" || !url || !url.startsWith("http")) return;
  if (preloadedImages.has(url)) return;
  preloadedImages.add(url);
  // Keep queue bounded so rapid filter switches don't stall on stale images
  if (imageQueue.length > 48) imageQueue.splice(0, imageQueue.length - 48);
  // Shorts preloads jump ahead of queued Explore grid images
  if (priority) imageQueue.unshift(url);
  else imageQueue.push(url);
  drainImageQueue();
}

function drainVideoQueue(): void {
  if (typeof window === "undefined") return;
  while (activeVideos < MAX_CONCURRENT_VIDEOS && videoQueue.length > 0) {
    const job = videoQueue.shift()!;
    activeVideos++;
    const startFetch = () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      const rangeEnd = Math.max(65_535, job.bytes - 1);
      // Warm opening segment (moov atom + opening GOP) into HTTP & CDN edge cache
      fetch(job.url, {
        headers: { Range: `bytes=0-${rangeEnd}` },
        signal: controller.signal,
        credentials: "omit",
      })
        .then((res) => {
          if (res.ok || res.status === 206) return res.arrayBuffer();
        })
        .catch(() => {})
        .finally(() => {
          window.clearTimeout(timeout);
          activeVideos = Math.max(0, activeVideos - 1);
          drainVideoQueue();
        });
    };
    if (job.priority) {
      startFetch();
    } else {
      scheduleIdle(startFetch);
    }
  }
}

export function preloadVideo(
  url?: string | null,
  bytes: number = DEFAULT_VIDEO_PREFETCH_BYTES,
  priority = false
): void {
  if (typeof window === "undefined" || !url || !url.startsWith("http")) return;
  if (!/\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)) return;
  if (preloadedVideos.has(url)) return;
  preloadedVideos.add(url);
  if (videoQueue.length > 20) videoQueue.splice(0, videoQueue.length - 20);
  if (priority) videoQueue.unshift({ url, bytes, priority: true });
  else videoQueue.push({ url, bytes, priority: false });
  drainVideoQueue();
}

/**
 * Drop every queued (not yet started) preload, e.g. when Shorts opens: the
 * Explore grid behind it must not hold sockets the active video needs.
 * Dropped URLs can be queued again later.
 */
export function clearPreloadQueues(): void {
  for (const url of imageQueue.splice(0)) preloadedImages.delete(url);
  for (const job of videoQueue.splice(0)) preloadedVideos.delete(job.url);
}

/**
 * Warm the very first Shorts slides before the user opens Shorts, so the
 * first video starts from cache instead of the network.
 */
export function prewarmReelsStart(
  ads: Ad[],
  resolveUrl: (url?: string | null) => string | null | undefined = (u) => u
): void {
  if (typeof window === "undefined" || ads.length === 0) return;
  for (let i = 0; i < Math.min(ads.length, 8); i++) {
    const ad = ads[i];
    preloadImage(
      resolveUrl(ad.thumbnail_url || ad.fallback_image_url) || undefined,
      i < 4
    );
    if (ad.brand_logo_url) preloadImage(ad.brand_logo_url, i < 4);
  }

  if (isConstrainedNetwork()) return;

  let warmedVideos = 0;
  for (let i = 0; i < Math.min(ads.length, 8) && warmedVideos < 4; i++) {
    const ad = ads[i];
    const firstSlideUrl =
      Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
        ? ad.carousel_cards[0]?.media_url
        : ad.media_url;
    if (firstSlideUrl && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(firstSlideUrl)) {
      preloadVideo(
        resolveUrl(firstSlideUrl) || firstSlideUrl,
        REELS_VIDEO_PREFETCH_BYTES,
        true
      );
      warmedVideos++;
    }
  }
}

export function preloadFeedWindow(
  ads: Ad[],
  startIndex: number,
  imageLookahead = 12,
  videoLookahead = 0
): void {
  if (typeof window === "undefined" || ads.length === 0) return;

  const endImg = Math.min(ads.length, startIndex + imageLookahead);
  for (let i = Math.max(0, startIndex); i < endImg; i++) {
    const ad = ads[i];
    preloadImage(ad.thumbnail_url || ad.fallback_image_url || ad.media_url);
  }

  let warmedVideos = 0;
  for (
    let i = Math.max(0, startIndex);
    i < Math.min(ads.length, startIndex + 24) && warmedVideos < videoLookahead;
    i++
  ) {
    const ad = ads[i];
    if (ad.media_type === "video" && ad.media_url) {
      preloadVideo(ad.media_url);
      warmedVideos++;
    }
  }
}

/**
 * Instagram-style multi-tier Reels preloader:
 * - Decodes poster images + brand logos for the next 6 slides ahead.
 * - Pre-warms the opening bytes of the videos right after the mounted
 *   `<video>` window (active + next), i.e. +2 and +3. Besides the browser
 *   cache this pulls the object into Cloudflare's edge, so the real request
 *   is an edge hit instead of an R2 origin fetch when the user swipes there.
 */
export function preloadReelsWindow(
  ads: Ad[],
  activeIndex: number,
  posterLookahead = 10,
  videoRangeLookahead = 5,
  resolveUrl: (url?: string | null) => string | null | undefined = (u) => u
): void {
  if (typeof window === "undefined" || ads.length === 0) return;

  const posterStart = Math.max(0, activeIndex + 1);
  const posterEnd = Math.min(ads.length, activeIndex + 1 + posterLookahead);
  for (let i = posterStart; i < posterEnd; i++) {
    const ad = ads[i];
    const poster =
      ad.thumbnail_url ||
      ad.fallback_image_url ||
      (ad.media_type !== "video" ? ad.media_url : null);
    // Preload the exact URL the slide will render, or the browser cache misses.
    preloadImage(resolveUrl(poster), true);
    if (ad.brand_logo_url) {
      preloadImage(ad.brand_logo_url);
    }
  }

  // Skip Range video prefetch entirely on Data Saver / 2G connections
  if (isConstrainedNetwork() || videoRangeLookahead <= 0) return;

  // Warm the opening segment just beyond the mounted `<video>` window ([-1..+3] -> +4..)
  let warmedVideos = 0;
  const videoStart = Math.max(0, activeIndex + 4);
  const videoEnd = Math.min(ads.length, activeIndex + 12);
  for (let i = videoStart; i < videoEnd && warmedVideos < videoRangeLookahead; i++) {
    const ad = ads[i];
    const firstSlideUrl =
      Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
        ? ad.carousel_cards[0]?.media_url
        : ad.media_url;
    if (firstSlideUrl && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(firstSlideUrl)) {
      preloadVideo(resolveUrl(firstSlideUrl) || firstSlideUrl, REELS_VIDEO_PREFETCH_BYTES, true);
      warmedVideos++;
    }
  }
}
