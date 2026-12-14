"use client";

import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  Eye,
  FastForward,
  Heart,
  Info,
  Play,
  Plus,
  Send,
  Sparkle,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { AdRankingMeta } from "@/lib/ad-ranking";
import {
  isConstrainedNetwork,
  prewarmReelsStart,
  preloadReelsWindow,
} from "@/lib/media-preloader";
import { rewriteLegacyMediaHost } from "@/lib/media-host";
import {
  abortVideoBufferFetch,
  clearReelsVideoBuffer,
  getBufferedVideoUrl,
  prewarmReelsVideoBlobs,
  subscribeVideoBuffer,
  syncReelsVideoBuffer,
} from "@/lib/reels-video-buffer";
import {
  buildReelsFeed,
  isAdAllowedInReelsTab,
  loadCachedBusinessProfile,
  loadTasteProfile,
  markAdSeen,
  recordReelsInteraction,
  rerankUpcomingReels,
  type ReelsBusinessProfile,
  type ReelsInteractionType,
  type ReelsTab,
  type ReelsTasteProfile,
} from "@/lib/reels-algorithm";
import type { Ad, Board, Brand } from "@/lib/types";
import { detectSeasonalSale } from "@/lib/seasonal-sales";
import { flattenFoldersForPicker } from "@/lib/folder-tree";
import { getActiveDays, isVideoMediaUrl } from "@/lib/url-parser";
import { AiAnalysisPanel } from "./AiAnalysisPanel";
import { ShareToColleagueSheet } from "./ShareToColleagueSheet";

// ---------------------------------------------------------------------------
// Semantic DNA personalization cache (module-level, shared with prewarmReels)
// ---------------------------------------------------------------------------
const SEMANTIC_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedSemanticScores: {
  scores: Record<string, number>;
  fetchedAt: number;
  seedSig: string;
} | null = null;
let semanticFetchInflight: Promise<Record<string, number>> | null = null;

function buildSemanticSeedSig(
  profile: ReelsTasteProfile,
  business?: ReelsBusinessProfile | null
): string {
  const biz = business
    ? `${business.company || ""}|${business.business_niche || ""}|${business.business_description || ""}|${(business.preferred_formats || []).join(",")}`
    : "";
  return `${profile.recentEngagedIds.slice(0, 10).join(",")}:${profile.recentSkippedIds.slice(0, 6).join(",")}:${biz}`;
}

async function fetchSemanticScores(
  profile: ReelsTasteProfile,
  business?: ReelsBusinessProfile | null,
  force = false
): Promise<Record<string, number>> {
  if (typeof window === "undefined") return {};
  const seedSig = buildSemanticSeedSig(profile, business);
  if (
    !force &&
    cachedSemanticScores &&
    Date.now() - cachedSemanticScores.fetchedAt < SEMANTIC_CACHE_TTL_MS &&
    cachedSemanticScores.seedSig === seedSig
  ) {
    return cachedSemanticScores.scores;
  }
  if (semanticFetchInflight && !force) {
    return semanticFetchInflight;
  }

  const req = fetch("/api/reels-personalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      watchedIds: profile.recentEngagedIds.slice(0, 30),
      skippedIds: profile.recentSkippedIds.slice(0, 20),
      business: business || loadCachedBusinessProfile() || undefined,
    }),
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { ok?: boolean; scores?: Record<string, number> } | null) => {
      const scores = data?.ok && data.scores ? data.scores : {};
      cachedSemanticScores = {
        scores,
        fetchedAt: Date.now(),
        seedSig,
      };
      return scores;
    })
    .catch(() => cachedSemanticScores?.scores ?? {})
    .finally(() => {
      if (semanticFetchInflight === req) {
        semanticFetchInflight = null;
      }
    });

  semanticFetchInflight = req;
  return req;
}

// ---------------------------------------------------------------------------
// Prewarm: the app builds the opening Shorts feed while idle (before the user
// taps Shorts) and starts loading its first videos, so opening is instant.
// ---------------------------------------------------------------------------
interface PrewarmedReelsFeed {
  ads: Ad[];
  brands: Brand[];
  rankIndex: Map<string, AdRankingMeta>;
  seed: number;
  profile: ReelsTasteProfile;
  ids: string[];
}
let prewarmedReelsFeed: PrewarmedReelsFeed | null = null;

function computeReelsStart(
  ads: Ad[],
  brands: Brand[],
  rankIndex: Map<string, AdRankingMeta>,
  businessProfile?: ReelsBusinessProfile | null,
  semanticScores?: Record<string, number>
): PrewarmedReelsFeed {
  const seed = Math.floor(Math.random() * 1_000_000) + 1;
  const profile = loadTasteProfile(ads, brands);
  const resolvedBusiness = businessProfile ?? loadCachedBusinessProfile();
  const resolvedSemantic = semanticScores ?? cachedSemanticScores?.scores;
  const ids = buildReelsFeed({
    tab: "for-you",
    ads,
    brands,
    rankIndex,
    profile,
    sessionSeed: seed,
    businessProfile: resolvedBusiness,
    semanticScores: resolvedSemantic,
  }).map((a) => a.id);
  return { ads, brands, rankIndex, seed, profile, ids };
}

export function prewarmReels(
  ads: Ad[],
  brands: Brand[],
  rankIndex: Map<string, AdRankingMeta>,
  businessProfile?: ReelsBusinessProfile | null
): void {
  if (typeof window === "undefined" || ads.length === 0) return;
  const prev = prewarmedReelsFeed;
  if (prev && prev.ads === ads && prev.brands === brands && prev.rankIndex === rankIndex) {
    return;
  }
  const resolvedBusiness = businessProfile ?? loadCachedBusinessProfile();
  const next = computeReelsStart(
    ads,
    brands,
    rankIndex,
    resolvedBusiness,
    cachedSemanticScores?.scores
  );
  prewarmedReelsFeed = next;
  const byId = new Map(ads.map((a) => [a.id, a]));
  const first: Ad[] = [];
  for (const id of next.ids.slice(0, 6)) {
    const a = byId.get(id);
    if (a) first.push(a);
  }
  prewarmReelsStart(first, resolveFastMediaUrl);
  const prewarmVideoUrls = first
    .map((a) => {
      const raw =
        Array.isArray(a.carousel_cards) && a.carousel_cards.length >= 2
          ? a.carousel_cards[0]?.media_url
          : a.media_url;
      return resolveFastMediaUrl(raw);
    })
    .filter((u): u is string => Boolean(u));
  prewarmReelsVideoBlobs(prewarmVideoUrls);
  // Warm semantic DNA scores in the background before the user taps Shorts
  void fetchSemanticScores(next.profile, resolvedBusiness).then((scores) => {
    if (Object.keys(scores).length > 0 && prewarmedReelsFeed === next) {
      prewarmedReelsFeed = computeReelsStart(
        ads,
        brands,
        rankIndex,
        resolvedBusiness,
        scores
      );
    }
  });
}

interface AdReelsViewProps {
  ads: Ad[];
  brands: Brand[];
  boards: Board[];
  rankIndex: Map<string, AdRankingMeta>;
  businessProfile?: ReelsBusinessProfile | null;
  isPausedByModal?: boolean;
  onClose: () => void;
  onOpenAd: (ad: Ad) => void;
  onOpenBrand: (brandId: string) => void;
  onUpdateAd: (adId: string, patch: Partial<Ad>) => void;
  onToggleFavorite: (adId: string, nextFav: boolean) => void;
  onToggleBoard: (adId: string, boardId: string) => void;
  onCreateBoard: (name: string) => void;
  onToast?: (msg: string) => void;
}


// Number of snap slots rendered; grows in steps as the user scrolls down.
const SLOT_STEP = 120;

// isAdAllowedInReelsTab runs seasonal regex detection; cache it per ad object
// so a swipe never re-scans thousands of ads.
const reelsAllowedCache = new WeakMap<Ad, Map<string, boolean>>();
function isAllowedCached(ad: Ad, tab: ReelsTab): boolean {
  const dayKey = `${tab}|${new Date().toDateString()}`;
  let entry = reelsAllowedCache.get(ad);
  if (!entry) {
    entry = new Map();
    reelsAllowedCache.set(ad, entry);
  }
  let allowed = entry.get(dayKey);
  if (allowed === undefined) {
    allowed = isAdAllowedInReelsTab(ad, tab);
    entry.set(dayKey, allowed);
  }
  return allowed;
}


function formatCompactCount(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return "1.2K";
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
}

const r2SignedUrlCache = new Map<
  string,
  { url: string; expiresAt: number }
>();

function extractR2KeyFromUrl(url?: string | null): string | null {
  const clean = (url || "").trim();
  if (!clean) return null;
  const match = clean.match(
    /^https?:\/\/(?:[^/]+\.r2\.dev|media\.tryflake\.com)\/((?:ads|brands|uploads)\/[^?#]+)/i
  );
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function getCachedDirectR2Url(url?: string | null): string | null {
  const key = extractR2KeyFromUrl(url);
  if (!key) return null;
  const entry = r2SignedUrlCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt - Date.now() < 300_000) {
    r2SignedUrlCache.delete(key);
    return null;
  }
  return entry.url;
}

function toR2MediaProxyUrl(url?: string | null, nonce = 0): string | null {
  const key = extractR2KeyFromUrl(url);
  if (!key) return null;
  return `/api/r2-media?key=${encodeURIComponent(key)}${nonce > 0 ? `&r=${nonce}` : ""}`;
}

// ---------------------------------------------------------------------------
// Batched R2 presign store (module-level, shared by every slide).
// Slides wait for their keys to resolve before choosing a source, so a video
// never starts on the slow redirect URL and then restarts on the presigned one.
// ---------------------------------------------------------------------------
const r2PresignInflight = new Set<string>();
const r2PresignListeners = new Set<() => void>();
let r2PresignDisabled = false;

function notifyR2PresignListeners() {
  for (const fn of r2PresignListeners) fn();
}

function requestR2Presign(urls: Array<string | null | undefined>): void {
  if (typeof window === "undefined" || r2PresignDisabled) return;
  const keys: string[] = [];
  for (const url of urls) {
    const key = extractR2KeyFromUrl(url);
    if (!key || r2PresignInflight.has(key) || getCachedDirectR2Url(url)) continue;
    if (!keys.includes(key)) keys.push(key);
  }
  if (keys.length === 0) return;

  for (let i = 0; i < keys.length; i += 80) {
    const chunk = keys.slice(i, i + 80);
    chunk.forEach((k) => r2PresignInflight.add(k));
    fetch("/api/r2-media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: chunk }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: { ok?: boolean; urls?: Record<string, string>; expiresIn?: number } | null
        ) => {
          if (data?.ok && data.expiresIn === 0) {
            // Server has no R2 credentials: stop waiting for presigns entirely.
            r2PresignDisabled = true;
          }
          if (data?.ok && data.urls) {
            const ttlMs = Math.max(600, data.expiresIn || 7200) * 1000;
            const expiresAt = Date.now() + ttlMs;
            for (const [k, signedUrl] of Object.entries(data.urls)) {
              if (typeof signedUrl === "string" && signedUrl) {
                r2SignedUrlCache.set(k, { url: signedUrl, expiresAt });
              }
            }
          }
        }
      )
      .catch(() => {})
      .finally(() => {
        chunk.forEach((k) => r2PresignInflight.delete(k));
        notifyR2PresignListeners();
      });
  }
}

/**
 * URL to preload/play first. The public R2 URL is stable and served with
 * `Cache-Control: immutable`, so the browser's disk cache hits on every revisit
 * and no signing round-trip is needed. Presigned URLs change every session
 * (always a cache miss) and are only used as a fallback host.
 */
function resolveFastMediaUrl(url?: string | null): string | null {
  const clean = (url || "").trim();
  return clean ? rewriteLegacyMediaHost(clean) : null;
}

function getSlideVideoUrl(ad?: Ad | null): string {
  if (!ad) return "";
  const raw =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
      ? ad.carousel_cards[0]?.media_url
      : ad.media_url;
  return resolveFastMediaUrl(raw) || "";
}

function buildVideoSources(
  mediaUrl: string,
  nonce: number,
  bufferedBlobUrl?: string | null
): string[] {
  const list: string[] = [];
  const push = (u?: string | null) => {
    if (u && !list.includes(u)) list.push(u);
  };
  const canonicalUrl = resolveFastMediaUrl(mediaUrl) || mediaUrl;
  const presigned = getCachedDirectR2Url(canonicalUrl);
  const isR2 = Boolean(extractR2KeyFromUrl(canonicalUrl));
  const bust = (u: string) =>
    nonce > 0 ? `${u}${u.includes("?") ? "&" : "?"}r=${nonce}` : u;
  // 1. RAM blob URL first (0ms network, instant AVPlayer decode on iOS Safari)
  if (bufferedBlobUrl && nonce === 0) {
    push(bufferedBlobUrl);
  }
  // 2. Cloudflare-cached media.tryflake.com URL
  push(bust(canonicalUrl));
  // 3. Presigned R2 fallback on separate host
  push(presigned);
  if (isR2 && !r2PresignDisabled) push(toR2MediaProxyUrl(canonicalUrl, nonce));
  return list;
}

function formatScrubTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const whole = Math.floor(sec);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

function getPosterCandidates(ad: Ad, slideIdx: number): string[] {
  const carousel =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
      ? ad.carousel_cards
      : null;
  const slide = carousel ? carousel[Math.min(slideIdx, carousel.length - 1)] : null;

  const raw: string[] = [];
  const pushUnique = (url?: string | null) => {
    const clean = (url || "").trim();
    if (!clean || clean.startsWith("data:,") || isVideoMediaUrl(clean)) return;
    if (!raw.includes(clean)) raw.push(clean);
  };

  if (slide) {
    pushUnique(slide.thumbnail_url);
    pushUnique(slide.media_url);
  }
  pushUnique(ad.thumbnail_url);
  pushUnique(ad.media_url);
  pushUnique(ad.fallback_image_url);

  // Prefer direct presigned R2 URL from batch cache (0 redirects, 0 rate limits),
  // then /api/r2-media, then direct URL & /api/media-proxy fallback.
  const candidates: string[] = [];
  for (const url of raw) {
    // Stable public URL first (browser-cacheable), signed host as fallback.
    candidates.push(url);
    const directPresigned = getCachedDirectR2Url(url);
    if (directPresigned) {
      candidates.push(directPresigned);
    }
    const r2Poster = toR2MediaProxyUrl(url);
    if (r2Poster && !directPresigned) {
      candidates.push(r2Poster);
    }
    if (url.startsWith("https://") || url.startsWith("http://")) {
      candidates.push(`/api/media-proxy?url=${encodeURIComponent(url)}`);
    }
  }
  return candidates;
}

interface ReelSlideProps {
  ad: Ad;
  brand?: Brand;
  rankMeta?: AdRankingMeta;
  index: number;
  isActive: boolean;
  shouldMountVideo: boolean;
  preloadMode: "auto" | "metadata" | "none";
  bufferedBlobUrl?: string | null;
  signedVersion: number;
  isMuted: boolean;
  isPaused: boolean;
  isPausedByOverlay: boolean;
  onAutoplayMutedFallback: (fallback: boolean) => void;
  onTogglePlayPause: () => void;
  onDoubleTapLike: (ad: Ad) => void;
  onFastForwardChange: (active: boolean) => void;
  onToggleFavorite: (ad: Ad) => void;
  onOpenSaveSheet: (ad: Ad) => void;
  onOpenAiSheet: (ad: Ad) => void;
  onOpenDmSheet: (ad: Ad) => void;
  onOpenAd: (ad: Ad) => void;
  onOpenBrand: (brandId: string) => void;
  onProgress: (ratio: number) => void;
  onMediaReady: (index: number) => void;
}

const ReelSlide = React.memo(function ReelSlide({
  ad,
  brand,
  rankMeta,
  index,
  isActive,
  shouldMountVideo,
  preloadMode,
  bufferedBlobUrl,
  signedVersion,
  isMuted,
  isPaused,
  isPausedByOverlay,
  onAutoplayMutedFallback,
  onTogglePlayPause,
  onDoubleTapLike,
  onFastForwardChange,
  onToggleFavorite,
  onOpenSaveSheet,
  onOpenAiSheet,
  onOpenDmSheet,
  onOpenAd,
  onOpenBrand,
  onProgress,
  onMediaReady,
}: ReelSlideProps) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoRetry, setVideoRetry] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [videoReady, setVideoReady] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [spinnerKey, setSpinnerKey] = useState<string | null>(null);
  const [posterCandidateIdx, setPosterCandidateIdx] = useState(0);
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [isTallMedia, setIsTallMedia] = useState(
    ad.aspect_ratio !== "1:1"
  );
  const [heartBurst, setHeartBurst] = useState<{
    id: number;
    x: number;
    y: number;
  } | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [isFastForwarding, setIsFastForwarding] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTimeLabel, setScrubTimeLabel] = useState<string>("");

  const resolvedLogoUrl = (brand?.logo_url || ad.brand_logo_url || "").trim();
  const canShowLogo =
    Boolean(resolvedLogoUrl) &&
    !resolvedLogoUrl.startsWith("data:,") &&
    !logoFailed;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  // When a <video> leaves the DOM (slide scrolled away or source switched),
  // abort its download explicitly. iOS Safari otherwise keeps downloading the
  // whole detached file, and R2 only speaks HTTP/1.1 (~6 sockets per host), so
  // after a few swipes every socket is busy and the next video waits ~30s.
  const attachVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (!el) return;
    return () => {
      if (videoRef.current === el) videoRef.current = null;
      // Only release once the element is really gone (StrictMode / ref
      // re-attachment also runs this cleanup on a still-mounted element).
      window.setTimeout(() => {
        if (el.isConnected) return;
        try {
          el.pause();
          el.removeAttribute("src");
          el.load();
        } catch {
          // ignore teardown errors
        }
      }, 0);
    };
  }, []);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);
  const reportedReadyRef = useRef(false);
  const lastTapAtRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const heartBurstTimerRef = useRef<number | null>(null);
  const hold2xTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const autoRecoveredRef = useRef(false);
  const lastNetProgressAtRef = useRef(0);
  const lastProgressEmitRef = useRef(0);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickUntilRef = useRef<number>(0);

  const stopFastForward = useCallback(() => {
    if (hold2xTimerRef.current !== null) {
      window.clearTimeout(hold2xTimerRef.current);
      hold2xTimerRef.current = null;
    }
    pointerStartRef.current = null;
    const vid = videoRef.current;
    if (vid && vid.playbackRate !== 1) {
      try {
        vid.playbackRate = 1;
      } catch {
        // ignore rate errors
      }
    }
    setIsFastForwarding(false);
    onFastForwardChange(false);
  }, [onFastForwardChange]);

  const carousel =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
      ? ad.carousel_cards
      : null;
  const safeSlideIdx = carousel ? Math.min(slideIdx, carousel.length - 1) : 0;
  const activeSlide = carousel ? carousel[safeSlideIdx] : null;
  const activeMediaUrl = activeSlide ? activeSlide.media_url : ad.media_url;
  const isVideoSlide = isVideoMediaUrl(activeMediaUrl);
  const isVideo = isVideoSlide && !videoFailed;
  // Sources are chosen immediately from the public URL (no presign wait) and
  // locked per slide; signedVersion only re-renders when fallback presigns land.
  void signedVersion;
  const gateOpen = true;

  const posterCandidates = useMemo(
    () => (gateOpen ? getPosterCandidates(ad, safeSlideIdx) : []),
    [ad, safeSlideIdx, gateOpen]
  );
  const posterUrl =
    posterCandidateIdx < posterCandidates.length
      ? posterCandidates[posterCandidateIdx]
      : "";
  const posterExhausted =
    gateOpen && posterCandidateIdx >= posterCandidates.length;
  const videoSources = useMemo(
    () =>
      gateOpen && activeMediaUrl && isVideoSlide
        ? buildVideoSources(activeMediaUrl, reloadNonce, bufferedBlobUrl)
        : [],
    [gateOpen, activeMediaUrl, isVideoSlide, reloadNonce, bufferedBlobUrl]
  );
  const effectiveVideoUrl =
    videoSources[Math.min(videoRetry, Math.max(0, videoSources.length - 1))] || "";

  const notifyMediaReady = useCallback(() => {
    if (reportedReadyRef.current) return;
    reportedReadyRef.current = true;
    onMediaReady(index);
  }, [index, onMediaReady]);

  useEffect(() => {
    reportedReadyRef.current = false;
  }, [effectiveVideoUrl]);

  // Static image slides are ready immediately on active so next video starts buffering at 0ms
  useEffect(() => {
    if (isActive && !isVideo) {
      notifyMediaReady();
    }
  }, [isActive, isVideo, notifyMediaReady]);

  // Sync active slide playback, pre-buffering & persistent mute state (never resets global isMuted)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !isVideo || !shouldMountVideo) return;

    if (!isActive) {
      if (hold2xTimerRef.current !== null) {
        window.clearTimeout(hold2xTimerRef.current);
        hold2xTimerRef.current = null;
      }
      pointerStartRef.current = null;
      if (vid.playbackRate !== 1) {
        try {
          vid.playbackRate = 1;
        } catch {
          // ignore rate errors
        }
      }
      if (vid.dataset.audioUnlocked !== "priming") {
        vid.muted = true;
        vid.pause();
      }
      return;
    }

    vid.muted = isMuted;

    if (isPaused || isPausedByOverlay) {
      if (hold2xTimerRef.current !== null) {
        window.clearTimeout(hold2xTimerRef.current);
        hold2xTimerRef.current = null;
      }
      pointerStartRef.current = null;
      if (vid.playbackRate !== 1) {
        try {
          vid.playbackRate = 1;
        } catch {
          // ignore rate errors
        }
      }
      vid.pause();
      return;
    }

    let retryOnTouch: (() => void) | null = null;
    const cleanupTouchRetry = () => {
      if (retryOnTouch) {
        window.removeEventListener("touchstart", retryOnTouch);
        window.removeEventListener("pointerdown", retryOnTouch);
        retryOnTouch = null;
      }
    };

    const attemptPlay = () => {
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            if (!vid.muted) {
              vid.dataset.audioUnlocked = "1";
              onAutoplayMutedFallback(false);
            }
          })
          .catch((err: unknown) => {
            const name = (err as { name?: string })?.name;
            if (name === "NotAllowedError" && !vid.muted) {
              // Mute ONLY this playback attempt temporarily without changing global isMuted!
              vid.muted = true;
              onAutoplayMutedFallback(true);
              vid.play().catch(() => {});
              cleanupTouchRetry();
              retryOnTouch = () => {
                if (!isMuted) {
                  vid.muted = false;
                  vid.play()
                    .then(() => {
                      vid.dataset.audioUnlocked = "1";
                      onAutoplayMutedFallback(false);
                    })
                    .catch(() => {});
                }
                cleanupTouchRetry();
              };
              window.addEventListener("touchstart", retryOnTouch, {
                passive: true,
                once: true,
              });
              window.addEventListener("pointerdown", retryOnTouch, {
                passive: true,
                once: true,
              });
            }
          });
      }
    };

    if (vid.readyState >= 2) {
      if (!videoReady) {
        queueMicrotask(() => {
          setVideoReady(true);
          setIsBuffering(false);
          notifyMediaReady();
        });
      }
      attemptPlay();
      return cleanupTouchRetry;
    }

    // If still buffering on slow networks, play immediately when first frame decodes
    const onCanPlay = () => {
      attemptPlay();
    };
    vid.addEventListener("canplay", onCanPlay, { once: true });
    attemptPlay();
    return () => {
      vid.removeEventListener("canplay", onCanPlay);
      cleanupTouchRetry();
    };
  }, [
    isActive,
    isPaused,
    isPausedByOverlay,
    isMuted,
    isVideo,
    shouldMountVideo,
    notifyMediaReady,
    onAutoplayMutedFallback,
  ]);

  // 350ms grace timer before showing spinner so fast-starting videos never flash a loader
  const spinnerEligible =
    isActive && isVideoSlide && !videoReady && !videoFailed && !isPaused && !isPausedByOverlay;
  const currentSpinnerId = `${index}:${effectiveVideoUrl}`;
  useEffect(() => {
    if (!spinnerEligible) return;
    const timer = window.setTimeout(() => {
      setSpinnerKey(currentSpinnerId);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [spinnerEligible, currentSpinnerId]);
  const showBufferingSpinner = spinnerEligible && spinnerKey === currentSpinnerId;

  // Delay playback head reset until swipe transition settles (prevents visual jump mid-swipe)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || isActive) return;
    const timer = window.setTimeout(() => {
      try {
        vid.currentTime = 0;
      } catch {
        // ignore seek errors while loading metadata
      }
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = "scaleX(0)";
      }
    }, 320);
    return () => window.clearTimeout(timer);
  }, [isActive]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (heartBurstTimerRef.current) {
        window.clearTimeout(heartBurstTimerRef.current);
      }
      if (hold2xTimerRef.current !== null) {
        window.clearTimeout(hold2xTimerRef.current);
      }
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  // Stall recovery: only act when the network has made NO progress for 5s.
  // A slow-but-downloading video keeps its source (switching restarts from 0).
  useEffect(() => {
    if (
      !isActive ||
      !isVideoSlide ||
      !shouldMountVideo ||
      isPaused ||
      isPausedByOverlay ||
      videoReady ||
      videoFailed ||
      !effectiveVideoUrl
    ) {
      return;
    }
    lastNetProgressAtRef.current = performance.now();
    const interval = window.setInterval(() => {
      const vid = videoRef.current;
      if (!vid || vid.readyState >= 2) return;
      if (performance.now() - lastNetProgressAtRef.current < 5000) return;
      lastNetProgressAtRef.current = performance.now();
      const maxRetry = Math.max(0, videoSources.length - 1);
      if (videoRetry < maxRetry) {
        requestR2Presign([activeMediaUrl, activeSlide?.thumbnail_url, ad.thumbnail_url]);
        setVideoRetry((r) => (r < maxRetry ? r + 1 : r));
      } else {
        try {
          vid.load();
          vid.play().catch(() => {});
        } catch {
          // ignore reload errors
        }
      }
    }, 1500);
    return () => window.clearInterval(interval);
  }, [
    isActive,
    isVideoSlide,
    shouldMountVideo,
    isPaused,
    isPausedByOverlay,
    videoReady,
    videoFailed,
    videoRetry,
    videoSources.length,
    effectiveVideoUrl,
  ]);

  // Global safety release for 2x hold so releasing outside the container never gets stuck
  useEffect(() => {
    if (!isFastForwarding) return;
    const handleRelease = () => {
      suppressNextClickUntilRef.current = Date.now() + 260;
      stopFastForward();
    };
    window.addEventListener("pointerup", handleRelease, { passive: true });
    window.addEventListener("pointercancel", handleRelease, { passive: true });
    window.addEventListener("touchend", handleRelease, { passive: true });
    window.addEventListener("blur", handleRelease);
    return () => {
      window.removeEventListener("pointerup", handleRelease);
      window.removeEventListener("pointercancel", handleRelease);
      window.removeEventListener("touchend", handleRelease);
      window.removeEventListener("blur", handleRelease);
    };
  }, [isFastForwarding, stopFastForward]);

  // 60/120fps rAF progress bar updates (zero React re-renders during playback)
  useEffect(() => {
    if (
      !isActive ||
      !isVideo ||
      !shouldMountVideo ||
      !videoReady ||
      isPaused ||
      isPausedByOverlay
    ) {
      return;
    }
    let rafId = 0;
    const tick = () => {
      const vid = videoRef.current;
      if (vid && vid.duration > 0 && !isScrubbingRef.current) {
        const ratio = Math.min(1, Math.max(0, vid.currentTime / vid.duration));
        if (progressBarRef.current) {
          progressBarRef.current.style.transform = `scaleX(${ratio})`;
        }
        const now = performance.now();
        if (now - lastProgressEmitRef.current >= 450) {
          lastProgressEmitRef.current = now;
          onProgress(ratio);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    isActive,
    isVideo,
    shouldMountVideo,
    videoReady,
    isPaused,
    isPausedByOverlay,
    onProgress,
  ]);

  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() < suppressNextClickUntilRef.current) {
      return;
    }
    const now = Date.now();
    if (now - lastTapAtRef.current < 240) {
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapAtRef.current = 0;
      const rect = e.currentTarget.getBoundingClientRect();
      const tapX = e.clientX > 0 ? e.clientX - rect.left : rect.width / 2;
      const tapY = e.clientY > 0 ? e.clientY - rect.top : rect.height / 2;
      onDoubleTapLike(ad);
      setHeartBurst({ id: now, x: tapX, y: tapY });
      if (heartBurstTimerRef.current) {
        window.clearTimeout(heartBurstTimerRef.current);
      }
      heartBurstTimerRef.current = window.setTimeout(() => {
        setHeartBurst(null);
        heartBurstTimerRef.current = null;
      }, 640);
      return;
    }

    lastTapAtRef.current = now;
    if (singleTapTimerRef.current) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      onTogglePlayPause();
      singleTapTimerRef.current = null;
    }, 180);
  };

  const seekVideoFromClientX = useCallback((clientX: number) => {
    const track = scrubTrackRef.current;
    const vid = videoRef.current;
    if (!track || !vid || !Number.isFinite(vid.duration) || vid.duration <= 0) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    try {
      const targetTime = ratio * vid.duration;
      vid.currentTime = targetTime;
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio})`;
      }
      setScrubTimeLabel(
        `${formatScrubTime(targetTime)} / ${formatScrubTime(vid.duration)}`
      );
    } catch {
      // ignore seek before ready
    }
  }, []);

  // Full reload: drop (possibly expired) presigns, fetch fresh ones, restart sources.
  const hardRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const urls = [
      activeMediaUrl,
      activeSlide?.thumbnail_url,
      ad.thumbnail_url,
      ad.fallback_image_url,
    ];
    for (const u of urls) {
      const k = extractR2KeyFromUrl(u);
      if (k) r2SignedUrlCache.delete(k);
    }
    requestR2Presign(urls);
    setReloadNonce((n) => n + 1);
    setPosterCandidateIdx(0);
    setPosterLoaded(false);
    setVideoFailed(false);
    setVideoRetry(0);
    setVideoReady(false);
    setIsBuffering(true);
  }, [activeMediaUrl, activeSlide?.thumbnail_url, ad.thumbnail_url, ad.fallback_image_url]);

  const stepCarousel = (delta: number) => {
    if (!carousel) return;
    setVideoFailed(false);
    setVideoRetry(0);
    setVideoReady(false);
    setIsBuffering(false);
    setPosterCandidateIdx(0);
    setPosterLoaded(false);
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = "scaleX(0)";
    }
    setSlideIdx((prev) => (prev + delta + carousel.length) % carousel.length);
  };

  const activeDays = Math.max(1, getActiveDays(ad.started_running_at));
  const formattedImpressions = formatCompactCount(
    rankMeta?.impressions || ad.eu_reach || 18_400
  );
  const categoryTag =
    ad.ai_analysis?.content_style ||
    ad.hook_category ||
    brand?.category ||
    (isVideo ? "Video creative" : carousel ? "Carousel" : "Static ad");
  const seasonalSale = detectSeasonalSale(ad);

  const isSaved = ad.board_ids.length > 0;
  const brandHandle = ad.brand_handle?.startsWith("@")
    ? ad.brand_handle
    : `@${(ad.brand_handle || ad.brand_name).toLowerCase().replace(/[^a-z0-9]/g, "")}`;

  return (
    <article
      data-reel-active={isActive ? "true" : undefined}
      aria-label={ad.headline || ad.brand_name}
      className="reel-slide relative h-full w-full overflow-hidden bg-black"
    >
      {/* Interactive Media Canvas */}
      <div
        onClick={handleStageTap}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (!isActive || !isVideo || isPaused || isPausedByOverlay) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          if (relX < 0.7 && relX > 0.25) return;
          pointerStartRef.current = { x: e.clientX, y: e.clientY };
          if (hold2xTimerRef.current !== null) {
            window.clearTimeout(hold2xTimerRef.current);
          }
          hold2xTimerRef.current = window.setTimeout(() => {
            hold2xTimerRef.current = null;
            if (singleTapTimerRef.current) {
              window.clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            const vid = videoRef.current;
            if (vid) {
              try {
                vid.playbackRate = 2;
              } catch {
                // ignore rate error
              }
            }
            if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
              navigator.vibrate(10);
            }
            suppressNextClickUntilRef.current = Date.now() + 10_000;
            setIsFastForwarding(true);
            onFastForwardChange(true);
          }, 180);
        }}
        onPointerMove={(e) => {
          if (!pointerStartRef.current || hold2xTimerRef.current === null) return;
          const dx = Math.abs(e.clientX - pointerStartRef.current.x);
          const dy = Math.abs(e.clientY - pointerStartRef.current.y);
          if (dx > 18 || dy > 18) {
            window.clearTimeout(hold2xTimerRef.current);
            hold2xTimerRef.current = null;
            pointerStartRef.current = null;
          }
        }}
        onPointerUp={() => {
          if (isFastForwarding) {
            suppressNextClickUntilRef.current = Date.now() + 260;
          }
          stopFastForward();
        }}
        onPointerCancel={() => {
          if (isFastForwarding) {
            suppressNextClickUntilRef.current = Date.now() + 260;
          }
          stopFastForward();
        }}
        onPointerLeave={() => {
          if (isFastForwarding) {
            suppressNextClickUntilRef.current = Date.now() + 260;
          }
          stopFastForward();
        }}
        className="reel-touch-surface relative flex h-full w-full cursor-pointer items-center justify-center bg-black"
      >
        {/* Lightweight ambient vignette for square / landscape ads (zero GPU blur cost) */}
        {isActive && !isTallMedia && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(255,255,255,0.06)_0%,rgba(0,0,0,0.92)_75%)]"
          />
        )}

        {/* Backing Poster Image (auto-retries via R2 presign & proxy fallback) */}
        {posterUrl && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            key={posterUrl}
            src={posterUrl}
            alt=""
            decoding="async"
            fetchPriority={isActive ? "high" : "low"}
            onLoad={(e) => {
              const img = e.currentTarget;
              setPosterLoaded(true);
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setIsTallMedia(img.naturalWidth / img.naturalHeight <= 0.82);
              }
            }}
            onError={() => {
              setPosterLoaded(false);
              setPosterCandidateIdx((prev) => prev + 1);
            }}
            className={`${
              isVideo && shouldMountVideo
                ? "pointer-events-none absolute inset-0 z-[1] m-auto"
                : "relative z-[1]"
            } ${
              posterLoaded && !(videoReady && isVideo && shouldMountVideo)
                ? "opacity-100"
                : "opacity-0"
            } transition-opacity duration-150 ${
              isTallMedia
                ? "h-full w-full object-cover"
                : "max-h-[82dvh] w-full object-contain"
            }`}
          />
        )}

        {/* Foreground Video (pre-buffered ahead of swipe, auto-retries via presign + backoff) */}
        {isVideo && shouldMountVideo && effectiveVideoUrl ? (
          <video
            ref={attachVideoRef}
            key={effectiveVideoUrl}
            src={effectiveVideoUrl}
            poster={posterLoaded && posterUrl ? posterUrl : undefined}
            playsInline
            loop
            muted={isActive ? isMuted : true}
            preload={preloadMode}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setIsTallMedia(v.videoWidth / v.videoHeight <= 0.82);
              }
            }}
            onLoadedData={() => {
              setVideoReady(true);
              setIsBuffering(false);
              notifyMediaReady();
            }}
            onCanPlay={() => {
              setVideoReady(true);
              setIsBuffering(false);
              notifyMediaReady();
            }}
            onPlaying={() => {
              setVideoReady(true);
              setIsBuffering(false);
              notifyMediaReady();
            }}
            onProgress={() => {
              lastNetProgressAtRef.current = performance.now();
            }}
            onWaiting={() => {
              if (isActive && !isBuffering) setIsBuffering(true);
            }}
            onStalled={() => {
              if (isActive && !isBuffering) setIsBuffering(true);
            }}
            onError={() => {
              if (retryTimerRef.current !== null) {
                window.clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
              }
              const failedUrl = effectiveVideoUrl;
              // A presigned URL that errors is most likely expired: forget it.
              if (failedUrl.includes("X-Amz-Signature")) {
                const k = extractR2KeyFromUrl(activeMediaUrl);
                if (k) r2SignedUrlCache.delete(k);
              }
              const maxRetry = Math.max(0, videoSources.length - 1);
              if (videoRetry < maxRetry) {
                requestR2Presign([activeMediaUrl, activeSlide?.thumbnail_url, ad.thumbnail_url]);
                setIsBuffering(true);
                retryTimerRef.current = window.setTimeout(() => {
                  retryTimerRef.current = null;
                  setVideoReady(false);
                  setVideoRetry((r) => (r < maxRetry ? r + 1 : r));
                }, 250);
              } else if (!autoRecoveredRef.current) {
                // One silent full reload with fresh presigns before giving up.
                autoRecoveredRef.current = true;
                setIsBuffering(true);
                retryTimerRef.current = window.setTimeout(() => {
                  retryTimerRef.current = null;
                  hardRetry();
                }, 700);
              } else {
                setVideoFailed(true);
                setIsBuffering(false);
                notifyMediaReady();
              }
            }}
            className={`relative z-[2] ${
              videoReady || !posterLoaded ? "opacity-100" : "opacity-0"
            } ${
              isTallMedia
                ? "h-full w-full object-cover"
                : "max-h-[82dvh] w-full object-contain"
            }`}
          />
        ) : null}

        {/* Failure overlay — absolutely positioned so it can never be pushed off-screen by the poster */}
        {(videoFailed || (!isVideoSlide && posterExhausted)) && (
          <div className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center px-6">
            <div className="pointer-events-auto flex max-w-[260px] flex-col items-center gap-2.5 rounded-2xl bg-black/70 px-5 py-4 text-center">
              {!posterLoaded && (
                <span className="line-clamp-3 text-[13px] font-medium text-white/90">
                  {ad.headline || ad.brand_name}
                </span>
              )}
              <span className="text-[12px] text-white/70">
                {isVideoSlide ? "Videoen kunne ikke indlæses" : "Billedet kunne ikke indlæses"}
              </span>
              <button
                type="button"
                data-no-glass="true"
                onClick={(e) => {
                  e.stopPropagation();
                  autoRecoveredRef.current = false;
                  hardRetry();
                }}
                className="rounded-full border border-white/25 bg-white/15 px-4 py-1.5 text-[12px] font-semibold text-white active:scale-95"
              >
                Prøv igen
              </button>
            </div>
          </div>
        )}

        {/* Subtle Buffering Spinner while active video is loading (after 350ms grace) */}
        {showBufferingSpinner && (
          <div className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center">
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-white/25 border-t-white/90" />
          </div>
        )}

        {/* Center Play Indicator when Paused (native Instagram/TikTok style) */}
        {isActive && isPaused && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white shadow-xl backdrop-blur-md">
              <Play className="ml-0.5 h-6 w-6 fill-white text-white" />
            </div>
          </div>
        )}

        {/* Clean 2x Speed Pill Indicator (positioned cleanly near bottom during unobstructed 2x hold) */}
        {isActive && isFastForwarding && !isPaused && !isPausedByOverlay && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+78px)] z-30 flex justify-center lg:bottom-10">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-lg backdrop-blur-md">
              <FastForward className="h-3.5 w-3.5 fill-white text-white" />
              <span>2x speed</span>
            </span>
          </div>
        )}

        {/* Double-Tap Heart Burst at Exact Tap Coordinates */}
        {heartBurst && (
          <div
            key={heartBurst.id}
            className="animate-reel-heart pointer-events-none absolute z-30"
            style={{ left: heartBurst.x, top: heartBurst.y }}
          >
            <Heart className="h-20 w-20 fill-[#FF3040] text-[#FF3040] drop-shadow-[0_6px_18px_rgba(255,48,64,0.45)]" />
          </div>
        )}
      </div>

      {/* Carousel Controls if ad has multiple cards */}
      {carousel && (
        <>
          <button
            type="button"
            data-no-glass="true"
            onClick={(e) => {
              e.stopPropagation();
              stepCarousel(-1);
            }}
            aria-label="Forrige kort"
            className="absolute left-3 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white active:scale-90"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-no-glass="true"
            onClick={(e) => {
              e.stopPropagation();
              stepCarousel(1);
            }}
            aria-label="Næste kort"
            className="absolute right-16 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white active:scale-90"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <div className="pointer-events-none absolute inset-x-0 top-[4.8rem] z-20 flex justify-center gap-1">
            {carousel.map((_, cIdx) => (
              <span
                key={cIdx}
                className={`h-1 rounded-full transition-all ${
                  cIdx === safeSlideIdx ? "w-4 bg-white" : "w-1.5 bg-white/40"
                }`}
              />
            ))}
          </div>
        </>
      )}

      {/* Right Vertical Action Stack — fades out cleanly during 2x hold */}
      <div
        className={`absolute right-3 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+72px)] z-20 flex flex-col items-center gap-3.5 transition-opacity duration-150 lg:bottom-8 lg:right-3.5 lg:gap-5 ${
          isFastForwarding ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        {/* Like */}
        <button
          type="button"
          data-no-glass="true"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(ad);
          }}
          aria-label={ad.is_favorite ? "Fjern like" : "Synes godt om"}
          className="flex flex-col items-center gap-0.5 text-white transition-transform active:scale-90"
        >
          <Heart
            className={`h-7 w-7 transition-transform duration-150 drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] ${
              ad.is_favorite ? "scale-110 fill-[#FF3040] text-[#FF3040]" : "text-white"
            }`}
          />
          <span className="text-[11px] font-medium text-white/95 drop-shadow">
            {ad.is_favorite ? "Liked" : "Like"}
          </span>
        </button>

        {/* Save */}
        <button
          type="button"
          data-no-glass="true"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSaveSheet(ad);
          }}
          aria-label="Gem i mappe"
          className="flex flex-col items-center gap-0.5 text-white transition-transform active:scale-90"
        >
          <Bookmark
            className={`h-7 w-7 drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] ${
              isSaved ? "fill-white text-white" : "text-white"
            }`}
          />
          <span className="text-[11px] font-medium text-white/95 drop-shadow">
            {isSaved ? "Saved" : "Save"}
          </span>
        </button>

        {/* Send / DM */}
        <button
          type="button"
          data-no-glass="true"
          onClick={(e) => {
            e.stopPropagation();
            onOpenDmSheet(ad);
          }}
          aria-label="Send til kollega"
          className="flex flex-col items-center gap-0.5 text-white transition-transform active:scale-90"
        >
          <Send className="h-[26px] w-[26px] text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]" />
          <span className="text-[11px] font-medium text-white/95 drop-shadow">
            Send
          </span>
        </button>

        {/* Ad Inspect / Details */}
        <button
          type="button"
          data-no-glass="true"
          onClick={(e) => {
            e.stopPropagation();
            onOpenAd(ad);
          }}
          aria-label="Se annonce-detaljer"
          className="flex flex-col items-center gap-0.5 text-white transition-transform active:scale-90"
        >
          <Info className="h-[26px] w-[26px] text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]" />
          <span className="text-[11px] font-medium text-white/95 drop-shadow">
            Details
          </span>
        </button>

        {/* Brand Avatar Tile (bottom-right Instagram Reels anchor) */}
        <button
          type="button"
          data-no-glass="true"
          onClick={(e) => {
            e.stopPropagation();
            onOpenBrand(ad.brand_id);
          }}
          aria-label={`Åbn ${ad.brand_name}`}
          className="mt-0.5 flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl border-2 border-white/85 bg-white shadow-lg transition-transform active:scale-90"
        >
          {canShowLogo ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={resolvedLogoUrl}
              alt={ad.brand_name}
              onError={() => setLogoFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              className="flex h-full w-full items-center justify-center text-[11px] font-bold text-white"
              style={{ backgroundColor: ad.brand_avatar_color || "#0F172A" }}
            >
              {ad.brand_avatar_initials.slice(0, 2)}
            </span>
          )}
        </button>
      </div>

      {/* Bottom-Left Metadata Overlay — fades out cleanly during 2x hold */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/82 via-black/32 to-transparent pb-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+84px)] pt-20 transition-opacity duration-150 lg:pb-9 ${
          isFastForwarding ? "opacity-0" : "opacity-100"
        }`}
      >
        <div className="pl-4 pr-[4.5rem]">
          {/* Why this ad worked — Compact Glass Pill on Top Above Brand Name */}
          <button
            type="button"
            data-no-glass="true"
            onClick={(e) => {
              e.stopPropagation();
              onOpenAiSheet(ad);
            }}
            className={`pointer-events-auto mb-2 inline-flex max-w-full items-center gap-2 rounded-full border border-white/15 px-3 py-1.5 text-left transition-transform active:scale-[0.98] ${
              isActive ? "bg-white/[0.15] backdrop-blur-xl" : "bg-black/40"
            }`}
          >
            <Sparkle className="h-3.5 w-3.5 shrink-0 text-[#93ADFF]" />
            <span className="truncate text-[12.5px] font-semibold text-white">
              Why this ad worked
            </span>
            <span className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-white/15 text-white">
              <ChevronRight className="h-3 w-3" />
            </span>
          </button>

          {/* Brand Row (Avatar + Name + Handle) */}
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              data-no-glass="true"
              onClick={() => onOpenBrand(ad.brand_id)}
              className="flex min-w-0 items-center gap-2 text-left"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/35 bg-white shadow-sm">
                {canShowLogo ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={resolvedLogoUrl}
                    alt={ad.brand_name}
                    onError={() => setLogoFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span
                    className="flex h-full w-full items-center justify-center text-[10px] font-bold text-white"
                    style={{ backgroundColor: ad.brand_avatar_color || "#0F172A" }}
                  >
                    {ad.brand_avatar_initials.slice(0, 2)}
                  </span>
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-[14px] font-bold leading-tight text-white drop-shadow">
                  {ad.brand_name}
                </span>
                <span className="block truncate text-[11px] font-medium text-white/70 drop-shadow">
                  {brandHandle}
                </span>
              </span>
            </button>
          </div>

          <div className="mt-1.5 flex max-w-full flex-wrap items-center gap-1.5">
            <span className="inline-flex max-w-full shrink-0 items-center gap-1 overflow-hidden rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 text-[11px] font-medium text-white/95">
              <Eye className="h-3 w-3 shrink-0 text-white" />
              <span className="truncate">
                {formattedImpressions} · {activeDays}d
              </span>
            </span>

            <span className="inline-flex max-w-[170px] items-center overflow-hidden rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 text-[11px] font-medium text-white/95">
              <span className="truncate">{categoryTag}</span>
            </span>

            {seasonalSale && (
              <span className="inline-flex max-w-full shrink-0 items-center overflow-hidden rounded-full border border-[#FDE68A]/45 bg-[#FEF3C7]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#FDE68A]">
                <span className="truncate">{seasonalSale}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Raised Playtime / Scrub Progress Bar (60fps + timestamp pill while dragging) */}
      {isVideoSlide && (
        <div
          ref={scrubTrackRef}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            isScrubbingRef.current = true;
            setIsScrubbing(true);
            seekVideoFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!isScrubbingRef.current) return;
            seekVideoFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            isScrubbingRef.current = false;
            setIsScrubbing(false);
          }}
          onPointerCancel={() => {
            isScrubbingRef.current = false;
            setIsScrubbing(false);
          }}
          className="absolute inset-x-3 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+56px)] z-20 cursor-pointer py-2.5 lg:inset-x-0 lg:bottom-2"
        >
          {isScrubbing && scrubTimeLabel && (
            <div className="pointer-events-none mb-2 flex justify-center">
              <span className="rounded-full border border-white/15 bg-black/75 px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-white backdrop-blur-md">
                {scrubTimeLabel}
              </span>
            </div>
          )}
          <div
            className={`w-full overflow-hidden rounded-full bg-white/25 transition-[height] duration-100 lg:rounded-none ${
              isScrubbing ? "h-[6px]" : "h-[3px]"
            }`}
          >
            {isActive && isBuffering && !isPaused ? (
              <div className="h-full w-1/2 animate-pulse bg-white/85" />
            ) : (
              <div
                ref={progressBarRef}
                className="h-full w-full origin-left bg-white will-change-transform"
                style={{ transform: "scaleX(0)" }}
              />
            )}
          </div>
        </div>
      )}
    </article>
  );
});

export function AdReelsView({
  ads,
  brands,
  boards,
  rankIndex,
  businessProfile,
  isPausedByModal = false,
  onClose,
  onOpenAd,
  onOpenBrand,
  onUpdateAd,
  onToggleFavorite,
  onToggleBoard,
  onCreateBoard,
  onToast,
}: AdReelsViewProps) {
  const [activeTab, setActiveTab] = useState<ReelsTab>("for-you");
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeReadyIdx, setActiveReadyIdx] = useState<number>(-1);
  const [readySlides, setReadySlides] = useState<Set<number>>(() => new Set());
  const [isConstrained] = useState<boolean>(() => isConstrainedNetwork());
  const [isMuted, setIsMuted] = useState(false);
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState(false);
  const [signedVersion, setSignedVersion] = useState(0);
  const [bufferVersion, setBufferVersion] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isFastForwardOverlay, setIsFastForwardOverlay] = useState(false);
  const [folderSheetAdId, setFolderSheetAdId] = useState<string | null>(null);
  const [aiSheetAdId, setAiSheetAdId] = useState<string | null>(null);
  const [dmShareAdId, setDmShareAdId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");

  const sessionSeenIdsRef = useRef<Set<string>>(new Set());
  const swipesSinceRerankRef = useRef(0);
  const interactionsSinceSemanticRef = useRef(0);
  const rerankTimerRef = useRef<number | null>(null);
  const dwellFlushTimerRef = useRef<number | null>(null);
  const dwellStartRef = useRef<number>(0);
  const activeVideoProgressRef = useRef(0);
  const engagedCurrentRef = useRef(false);
  const prevIndexRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isScrollingRef = useRef(false);
  const flushPresignRef = useRef<(() => void) | null>(null);
  const flushBufferRef = useRef<(() => void) | null>(null);

  const brandById = useMemo(
    () => new Map(brands.map((b) => [b.id, b])),
    [brands]
  );

  const adsById = useMemo(() => new Map(ads.map((a) => [a.id, a])), [ads]);

  const resolvedBusinessProfile = useMemo(
    () => businessProfile ?? loadCachedBusinessProfile(),
    [businessProfile]
  );
  const semanticScoresRef = useRef<Record<string, number>>(
    cachedSemanticScores?.scores ?? {}
  );

  const [{ initialProfile, initialIds, initialSeed }] = useState(() => {
    // Reuse the feed the app prewarmed while idle (same inputs only), so the
    // first slides are exactly the ones whose videos are already loading.
    const cached = prewarmedReelsFeed;
    prewarmedReelsFeed = null;
    const start =
      cached &&
      cached.ads === ads &&
      cached.brands === brands &&
      cached.rankIndex === rankIndex
        ? cached
        : computeReelsStart(
            ads,
            brands,
            rankIndex,
            businessProfile ?? loadCachedBusinessProfile(),
            cachedSemanticScores?.scores
          );
    const { seed, profile, ids } = start;
    return { initialProfile: profile, initialIds: ids, initialSeed: seed };
  });

  const sessionSeedRef = useRef<number>(initialSeed);
  const tasteProfileRef = useRef<ReelsTasteProfile>(initialProfile);

  // Ordered sequence of ad IDs for the active Reels tab (preserves scroll/feed stability when an ad's favorite/boards update)
  const [feedOrderIds, setFeedOrderIds] = useState<string[]>(initialIds);
  const [lockedPrefixIds, setLockedPrefixIds] = useState<string[]>([]);
  const [slotLimit, setSlotLimit] = useState(SLOT_STEP);

  // Sync any newly added or updated ads cleanly into feedOrderIds
  const feedAds = useMemo(() => {
    const resolved: Ad[] = [];
    const seen = new Set<string>();
    // Slides ABOVE the current one are frozen exactly as they were shown:
    // removing/inserting one would shift every slide while scrollTop stays put,
    // which looks like the feed jumping.
    for (const id of lockedPrefixIds) {
      const fresh = adsById.get(id);
      if (fresh && !seen.has(id)) {
        seen.add(id);
        resolved.push(fresh);
      }
    }
    for (const id of feedOrderIds) {
      const fresh = adsById.get(id);
      if (fresh && !seen.has(id) && isAllowedCached(fresh, activeTab)) {
        seen.add(id);
        resolved.push(fresh);
      }
    }
    for (const ad of ads) {
      if (!seen.has(ad.id) && isAllowedCached(ad, activeTab)) {
        seen.add(ad.id);
        resolved.push(ad);
      }
    }
    return resolved;
  }, [lockedPrefixIds, feedOrderIds, adsById, ads, activeTab]);

  const feedAdsRef = useRef<Ad[]>(feedAds);

  useEffect(() => {
    feedAdsRef.current = feedAds;
  }, [feedAds]);

  useEffect(() => {
    dwellStartRef.current = Date.now();
  }, []);

  const folderSheetAd = useMemo(
    () => (folderSheetAdId ? adsById.get(folderSheetAdId) ?? null : null),
    [folderSheetAdId, adsById]
  );

  const aiSheetAd = useMemo(
    () => (aiSheetAdId ? adsById.get(aiSheetAdId) ?? null : null),
    [aiSheetAdId, adsById]
  );

  const dmShareAd = useMemo(
    () => (dmShareAdId ? adsById.get(dmShareAdId) ?? null : null),
    [dmShareAdId, adsById]
  );

  const isMutedRef = useRef(isMuted);
  const isPausedRef = useRef(isPaused);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  const primeVideosInGesture = useCallback((wantUnmuted: boolean) => {
    if (!wantUnmuted) return;
    const root = scrollContainerRef.current;
    if (!root) return;
    const videos = Array.from(root.querySelectorAll<HTMLVideoElement>("video"));
    // Fast-path: if all mounted videos are already unlocked & active is unmuted, do zero DOM/play work
    const needsWork = videos.some((vid) => {
      const isSlideActive = vid.closest("article")?.getAttribute("data-reel-active") === "true";
      if (isSlideActive) return vid.muted || vid.dataset.audioUnlocked !== "1";
      return vid.dataset.audioUnlocked !== "1";
    });
    if (!needsWork) return;
    for (const vid of videos) {
      const article = vid.closest("article");
      const isSlideActive = article?.getAttribute("data-reel-active") === "true";
      if (isSlideActive) {
        vid.muted = false;
        if (!isPausedRef.current) {
          const p = vid.play();
          if (p && typeof p.then === "function") {
            p.then(() => {
              vid.dataset.audioUnlocked = "1";
            }).catch(() => {});
          }
        }
      } else if (vid.dataset.audioUnlocked !== "1") {
        // Gesture-unlock upcoming/neighboring <video> elements muted so iOS Safari
        // clears the per-element autoplay audio lock before the user swipes to them.
        vid.dataset.audioUnlocked = "priming";
        vid.muted = true;
        const p = vid.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            vid.dataset.audioUnlocked = "1";
            const nowActive =
              vid.closest("article")?.getAttribute("data-reel-active") === "true";
            if (nowActive && !isMutedRef.current && !isPausedRef.current) {
              vid.muted = false;
            } else {
              vid.pause();
            }
          }).catch(() => {
            delete vid.dataset.audioUnlocked;
          });
        }
      }
    }
  }, []);

  const releaseAllVideos = useCallback(() => {
    const root = scrollContainerRef.current;
    if (!root) return;
    const videos = root.querySelectorAll<HTMLVideoElement>("video");
    for (const vid of videos) {
      try {
        vid.muted = true;
        vid.pause();
        vid.removeAttribute("src");
        vid.load();
      } catch {
        // ignore teardown errors
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      releaseAllVideos();
      clearReelsVideoBuffer();
    };
  }, [releaseAllVideos]);

  // Feed reorders (reranks) are held back while the user is swiping and applied
  // once the scroll has settled, so nothing changes under the finger.
  const pendingFeedOrderRef = useRef<string[] | null>(null);
  const applyFeedOrder = useCallback((ids: string[]) => {
    if (isScrollingRef.current) {
      pendingFeedOrderRef.current = ids;
      return;
    }
    pendingFeedOrderRef.current = null;
    setFeedOrderIds(ids);
  }, []);

  const recordSignal = useCallback(
    (ad: Ad, type: ReelsInteractionType, forceRerank = false) => {
      const nextProfile = recordReelsInteraction(
        tasteProfileRef.current,
        ad,
        brandById.get(ad.brand_id),
        type,
        sessionSeenIdsRef.current
      );
      tasteProfileRef.current = nextProfile;

      if (type === "like" || type === "save" || type === "inspect" || type === "share") {
        engagedCurrentRef.current = true;
      }

      if (forceRerank && activeTab === "for-you") {
        const reranked = rerankUpcomingReels({
          currentFeed: feedAdsRef.current,
          currentIndex: prevIndexRef.current,
          tab: activeTab,
          brands,
          rankIndex,
          profile: nextProfile,
          sessionSeed: sessionSeedRef.current,
          sessionSeenIds: sessionSeenIdsRef.current,
          businessProfile: resolvedBusinessProfile,
          semanticScores: semanticScoresRef.current,
        });
        applyFeedOrder(reranked.map((a) => a.id));
      }

      if (type !== "skip") {
        interactionsSinceSemanticRef.current += 1;
        if (type === "like" || type === "save" || interactionsSinceSemanticRef.current >= 6) {
          interactionsSinceSemanticRef.current = 0;
          void fetchSemanticScores(nextProfile, resolvedBusinessProfile, true).then(
            (scores) => {
              if (Object.keys(scores).length > 0) {
                semanticScoresRef.current = scores;
                if (activeTab === "for-you") {
                  const reranked = rerankUpcomingReels({
                    currentFeed: feedAdsRef.current,
                    currentIndex: prevIndexRef.current,
                    tab: activeTab,
                    brands,
                    rankIndex,
                    profile: tasteProfileRef.current,
                    sessionSeed: sessionSeedRef.current,
                    sessionSeenIds: sessionSeenIdsRef.current,
                    businessProfile: resolvedBusinessProfile,
                    semanticScores: scores,
                  });
                  applyFeedOrder(reranked.map((a) => a.id));
                }
              }
            }
          );
        }
      }
    },
    [activeTab, brandById, brands, rankIndex, applyFeedOrder, resolvedBusinessProfile]
  );

  const scheduleUpcomingRerank = useCallback(
    (profile: ReelsTasteProfile) => {
      if (activeTab !== "for-you") return;
      if (rerankTimerRef.current !== null) {
        window.clearTimeout(rerankTimerRef.current);
      }
      rerankTimerRef.current = window.setTimeout(() => {
        rerankTimerRef.current = null;
        startTransition(() => {
          const reranked = rerankUpcomingReels({
            currentFeed: feedAdsRef.current,
            currentIndex: prevIndexRef.current,
            tab: activeTab,
            brands,
            rankIndex,
            profile,
            sessionSeed: sessionSeedRef.current,
            sessionSeenIds: sessionSeenIdsRef.current,
            businessProfile: resolvedBusinessProfile,
            semanticScores: semanticScoresRef.current,
          });
          applyFeedOrder(reranked.map((a) => a.id));
        });
      }, 1400);
    },
    [activeTab, brands, rankIndex, applyFeedOrder, resolvedBusinessProfile]
  );

  // Ensure semantic DNA scores are loaded/fresh when Shorts opens
  useEffect(() => {
    let active = true;
    void fetchSemanticScores(tasteProfileRef.current, resolvedBusinessProfile).then(
      (scores) => {
        if (!active || Object.keys(scores).length === 0) return;
        semanticScoresRef.current = scores;
        if (activeTab === "for-you") {
          const reranked = rerankUpcomingReels({
            currentFeed: feedAdsRef.current,
            currentIndex: prevIndexRef.current,
            tab: activeTab,
            brands,
            rankIndex,
            profile: tasteProfileRef.current,
            sessionSeed: sessionSeedRef.current,
            sessionSeenIds: sessionSeenIdsRef.current,
            businessProfile: resolvedBusinessProfile,
            semanticScores: scores,
          });
          applyFeedOrder(reranked.map((a) => a.id));
        }
      }
    );
    return () => {
      active = false;
    };
  }, [activeTab, applyFeedOrder, brands, rankIndex, resolvedBusinessProfile]);

  useEffect(() => {
    return () => {
      if (rerankTimerRef.current !== null) {
        window.clearTimeout(rerankTimerRef.current);
      }
      if (dwellFlushTimerRef.current !== null) {
        window.clearTimeout(dwellFlushTimerRef.current);
      }
    };
  }, []);

  const flushDwellForIndex = useCallback(
    (leavingIdx: number, isClosing = false) => {
      const leavingAd = feedAdsRef.current[leavingIdx];
      if (!leavingAd) return;

      const dwellMs = Date.now() - dwellStartRef.current;
      const progress = activeVideoProgressRef.current;
      sessionSeenIdsRef.current.add(leavingAd.id);

      let signal: ReelsInteractionType | null = null;
      if (progress >= 0.85 || dwellMs >= 12_000) {
        signal = "complete";
      } else if (progress >= 0.45 || dwellMs >= 4_000) {
        signal = "watch";
      } else if (dwellMs < 1800 && !engagedCurrentRef.current) {
        signal = "skip";
      }

      if (isClosing) {
        if (dwellFlushTimerRef.current !== null) {
          window.clearTimeout(dwellFlushTimerRef.current);
          dwellFlushTimerRef.current = null;
        }
        if (rerankTimerRef.current !== null) {
          window.clearTimeout(rerankTimerRef.current);
          rerankTimerRef.current = null;
        }
        if (signal) {
          tasteProfileRef.current = recordReelsInteraction(
            tasteProfileRef.current,
            leavingAd,
            brandById.get(leavingAd.brand_id),
            signal,
            sessionSeenIdsRef.current
          );
        } else {
          tasteProfileRef.current = markAdSeen(
            tasteProfileRef.current,
            leavingAd.id,
            sessionSeenIdsRef.current
          );
        }
        return;
      }

      const targetAd = leavingAd;
      const targetBrand = brandById.get(targetAd.brand_id);
      const resolvedSignal = signal;
      if (dwellFlushTimerRef.current !== null) {
        window.clearTimeout(dwellFlushTimerRef.current);
      }
      // Defer synchronous localStorage write until scroll momentum finishes,
      // and ALWAYS remember every viewed video across sessions
      dwellFlushTimerRef.current = window.setTimeout(() => {
        dwellFlushTimerRef.current = null;
        if (resolvedSignal) {
          tasteProfileRef.current = recordReelsInteraction(
            tasteProfileRef.current,
            targetAd,
            targetBrand,
            resolvedSignal,
            sessionSeenIdsRef.current
          );
        } else {
          tasteProfileRef.current = markAdSeen(
            tasteProfileRef.current,
            targetAd.id,
            sessionSeenIdsRef.current
          );
        }
      }, 180);

      swipesSinceRerankRef.current += 1;
      if (activeTab === "for-you" && swipesSinceRerankRef.current >= 3) {
        swipesSinceRerankRef.current = 0;
        scheduleUpcomingRerank(tasteProfileRef.current);
      }
    },
    [activeTab, brandById, scheduleUpcomingRerank]
  );

  const handleSafeClose = useCallback(() => {
    flushDwellForIndex(prevIndexRef.current, true);
    releaseAllVideos();
    clearReelsVideoBuffer();
    onClose();
  }, [flushDwellForIndex, onClose, releaseAllVideos]);

  const switchTab = useCallback(
    (tab: ReelsTab) => {
      if (tab === activeTab) return;
      if (rerankTimerRef.current !== null) {
        window.clearTimeout(rerankTimerRef.current);
        rerankTimerRef.current = null;
      }
      flushDwellForIndex(prevIndexRef.current);

      const rebuilt = buildReelsFeed({
        tab,
        ads,
        brands,
        rankIndex,
        profile: tasteProfileRef.current,
        sessionSeed: sessionSeedRef.current,
        sessionSeenIds: sessionSeenIdsRef.current,
        businessProfile: resolvedBusinessProfile,
        semanticScores: semanticScoresRef.current,
      });

      setActiveTab(tab);
      pendingFeedOrderRef.current = null;
      setFeedOrderIds(rebuilt.map((a) => a.id));
      setLockedPrefixIds([]);
      setSlotLimit(SLOT_STEP);
      setActiveIndex(0);
      setActiveReadyIdx(-1);
      setIsPaused(false);
      prevIndexRef.current = 0;
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;

      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: "auto" });
      }
    },
    [activeTab, ads, brands, rankIndex, flushDwellForIndex, resolvedBusinessProfile]
  );

  // Switch iOS/mobile browser top status bar (theme-color + html/body bg) to sleek dark gray while Reels is open.
  // Detaching existing <meta name="theme-color"> tags and inserting a fresh one ensures iOS Safari & iOS Chrome
  // immediately repaint the top status bar chrome.
  useEffect(() => {
    const DARK_TOP_BAR = "#18181B";
    const existingMetas = Array.from(
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    );
    const detachedMetas = existingMetas.map((el) => ({
      el,
      parent: el.parentNode,
      nextSibling: el.nextSibling,
    }));
    existingMetas.forEach((el) => el.remove());

    const darkMeta = document.createElement("meta");
    darkMeta.name = "theme-color";
    darkMeta.content = DARK_TOP_BAR;
    document.head.appendChild(darkMeta);

    const prevHtmlBg = document.documentElement.style.backgroundColor;
    const prevBodyBg = document.body.style.backgroundColor;
    const prevColorScheme = document.documentElement.style.colorScheme;
    document.documentElement.style.backgroundColor = DARK_TOP_BAR;
    document.body.style.backgroundColor = DARK_TOP_BAR;
    document.documentElement.style.colorScheme = "dark";

    return () => {
      try {
        darkMeta.remove();
        // Restore detached meta tags in reverse order so adjacent siblings stay valid
        for (let i = detachedMetas.length - 1; i >= 0; i--) {
          const { el, parent, nextSibling } = detachedMetas[i];
          const targetParent = parent || document.head;
          if (nextSibling && nextSibling.parentNode === targetParent) {
            targetParent.insertBefore(el, nextSibling);
          } else {
            targetParent.appendChild(el);
          }
        }
        document.documentElement.style.backgroundColor = prevHtmlBg;
        document.body.style.backgroundColor = prevBodyBg;
        document.documentElement.style.colorScheme = prevColorScheme;
      } catch {
        // ignore cleanup DOM errors during rapid navigation
      }
    };
  }, []);

  const commitSlideTransition = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(
        0,
        Math.min(feedAdsRef.current.length - 1, nextIdx)
      );
      if (clamped === prevIndexRef.current) return;
      abortVideoBufferFetch(getSlideVideoUrl(feedAdsRef.current[clamped]));
      flushDwellForIndex(prevIndexRef.current);
      prevIndexRef.current = clamped;
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;
      setIsPaused(false);
      setLockedPrefixIds(
        feedAdsRef.current.slice(0, clamped).map((a) => a.id)
      );
      setActiveIndex(clamped);
      setSlotLimit((prev) =>
        clamped >= prev - 40 ? prev + SLOT_STEP : prev
      );
    },
    [flushDwellForIndex]
  );

  // Re-render slides when a buffered RAM blob lands — never mid-swipe.
  useEffect(() => {
    let pending = false;
    const flush = () => {
      if (isScrollingRef.current) {
        pending = true;
        return;
      }
      pending = false;
      setBufferVersion((v) => v + 1);
    };
    flushBufferRef.current = () => {
      if (pending) flush();
    };
    const unsubscribe = subscribeVideoBuffer(flush);
    return () => {
      unsubscribe();
      flushBufferRef.current = null;
    };
  }, []);

  // Re-render slides only if a fallback presign actually succeeded — never mid-swipe.
  useEffect(() => {
    let pending = false;
    const flush = () => {
      if (isScrollingRef.current) {
        pending = true;
        return;
      }
      pending = false;
      setSignedVersion((v) => v + 1);
    };
    flushPresignRef.current = () => {
      if (pending) flush();
    };
    r2PresignListeners.add(flush);
    return () => {
      r2PresignListeners.delete(flush);
      flushPresignRef.current = null;
    };
  }, []);

  const hasSlides = feedAds.length > 0;

  // Passive scroll sync + zero-latency imperative playback on swipe settle.
  // The active index is committed ONLY once the swipe settles, while the incoming
  // video begins playing imperatively at >84% snap with zero React lag.
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;

    let rafId: number | null = null;
    let settleTimer: number | null = null;
    let settleAttempts = 0;
    let touching = false;

    const handleSwipePlayback = (exactIdx: number) => {
      const curIdx = prevIndexRef.current;
      if (Math.abs(exactIdx - curIdx) > 0.25) {
        const departingVideo = root.querySelector<HTMLVideoElement>(
          `[data-reel-index="${curIdx}"] video`
        );
        if (departingVideo && (!departingVideo.muted || !departingVideo.paused)) {
          departingVideo.muted = true;
          departingVideo.pause();
        }
      }

      const nearestIdx = Math.round(exactIdx);
      if (
        nearestIdx !== curIdx &&
        Math.abs(exactIdx - nearestIdx) < 0.28 &&
        !isPausedRef.current
      ) {
        abortVideoBufferFetch(getSlideVideoUrl(feedAdsRef.current[nearestIdx]));
        const incomingVid = root.querySelector<HTMLVideoElement>(
          `[data-reel-index="${nearestIdx}"] video`
        );
        if (incomingVid && incomingVid.readyState >= 2 && incomingVid.paused) {
          incomingVid.muted = isMutedRef.current;
          const p = incomingVid.play();
          if (p && typeof p.catch === "function") {
            p.catch((err: unknown) => {
              const name = (err as { name?: string })?.name;
              if (name === "NotAllowedError" && !incomingVid.muted) {
                incomingVid.muted = true;
                incomingVid.play().catch(() => {});
              }
            });
          }
        }
      }
    };

    const trySettle = () => {
      settleTimer = null;
      const slideHeight = root.clientHeight;
      if (slideHeight <= 0) return;
      const exactIdx = root.scrollTop / slideHeight;
      const nearestIdx = Math.round(exactIdx);
      if (touching) return; // touchend will re-arm the settle check
      if (Math.abs(exactIdx - nearestIdx) > 0.04 && settleAttempts < 10) {
        // Still gliding into the snap point; check again shortly.
        settleAttempts++;
        settleTimer = window.setTimeout(trySettle, 45);
        return;
      }
      settleAttempts = 0;
      isScrollingRef.current = false;
      commitSlideTransition(nearestIdx);
      flushPresignRef.current?.();
      flushBufferRef.current?.();
      if (pendingFeedOrderRef.current) {
        const ids = pendingFeedOrderRef.current;
        pendingFeedOrderRef.current = null;
        setFeedOrderIds(ids);
      }
    };

    const armSettle = (delay: number) => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(trySettle, delay);
    };

    const handleScroll = () => {
      isScrollingRef.current = true;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          const slideHeight = root.clientHeight;
          if (slideHeight > 0) handleSwipePlayback(root.scrollTop / slideHeight);
        });
      }
      armSettle(40);
    };

    const handleTouchStart = () => {
      touching = true;
    };
    const handleTouchEnd = () => {
      touching = false;
      // Within user touch gesture, briefly prime +1 blob video so iOS Safari
      // pre-decodes frame 0 into GPU memory and clears per-element audio lock.
      const nextIdx = prevIndexRef.current + 1;
      const nextVid = root.querySelector<HTMLVideoElement>(
        `[data-reel-index="${nextIdx}"] video`
      );
      if (nextVid && nextVid.src.startsWith("blob:") && nextVid.readyState < 2) {
        nextVid.muted = true;
        const p = nextVid.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            const nowActive =
              nextVid.closest("article")?.getAttribute("data-reel-active") === "true";
            if (!nowActive) {
              nextVid.pause();
              try {
                nextVid.currentTime = 0;
              } catch {
                // ignore seek errors
              }
            }
          }).catch(() => {});
        }
      }
      if (isScrollingRef.current) armSettle(40);
    };

    root.addEventListener("scroll", handleScroll, { passive: true });
    root.addEventListener("scrollend", trySettle, { passive: true });
    root.addEventListener("touchstart", handleTouchStart, { passive: true });
    root.addEventListener("touchend", handleTouchEnd, { passive: true });
    root.addEventListener("touchcancel", handleTouchEnd, { passive: true });
    return () => {
      root.removeEventListener("scroll", handleScroll);
      root.removeEventListener("scrollend", trySettle);
      root.removeEventListener("touchstart", handleTouchStart);
      root.removeEventListener("touchend", handleTouchEnd);
      root.removeEventListener("touchcancel", handleTouchEnd);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      isScrollingRef.current = false;
    };
  }, [commitSlideTransition, hasSlides]);

  // Preload upcoming posters & brand logos immediately on slide change
  useEffect(() => {
    preloadReelsWindow(feedAds, activeIndex, 8, 0, resolveFastMediaUrl);
  }, [feedAds, activeIndex]);

  // Safety timeout: unlock RAM blob preloading even if active video takes >800ms
  useEffect(() => {
    const targetIdx = activeIndex;
    const timer = window.setTimeout(() => {
      setActiveReadyIdx((prev) => (prev === targetIdx ? prev : targetIdx));
    }, 800);
    return () => window.clearTimeout(timer);
  }, [activeIndex]);

  // Sequential RAM blob ring-buffer: preloads +1..+4 into local blob: URLs
  // ONLY once the active slide is ready, so 100% bandwidth stays on active playback.
  useEffect(() => {
    const keepUrls: string[] = [];
    const startKeep = Math.max(0, activeIndex - 1);
    const endKeep = Math.min(feedAds.length - 1, activeIndex + 4);
    for (let i = startKeep; i <= endKeep; i++) {
      const url = getSlideVideoUrl(feedAds[i]);
      if (url) keepUrls.push(url);
    }

    const prefetchOrder: string[] = [];
    const endPrefetch = Math.min(feedAds.length - 1, activeIndex + 4);
    for (let i = activeIndex + 1; i <= endPrefetch; i++) {
      const url = getSlideVideoUrl(feedAds[i]);
      if (url) prefetchOrder.push(url);
    }

    const bufferEnabled =
      activeReadyIdx === activeIndex || readySlides.has(activeIndex);
    syncReelsVideoBuffer(keepUrls, prefetchOrder, bufferEnabled);
  }, [feedAds, activeIndex, activeReadyIdx, readySlides]);

  const handleTogglePlayPause = useCallback(() => {
    setIsPaused((p) => !p);
  }, []);

  const handleSlideProgress = useCallback((ratio: number) => {
    if (ratio > activeVideoProgressRef.current) {
      activeVideoProgressRef.current = ratio;
    }
  }, []);

  const handleSlideReady = useCallback((idx: number) => {
    setReadySlides((prev) => {
      if (prev.has(idx)) return prev;
      const next = new Set<number>();
      for (const existing of prev) {
        if (existing >= idx - 2 && existing <= idx + 4) {
          next.add(existing);
        }
      }
      next.add(idx);
      return next;
    });
    const cur = prevIndexRef.current;
    if (idx === cur) {
      setActiveReadyIdx((prev) => (prev === idx ? prev : idx));
    }
  }, []);

  // Keyboard shortcuts (desktop convenience + Escape close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isPausedByModal) return;
      if (e.key === "Escape") {
        if (dmShareAdId) {
          setDmShareAdId(null);
        } else if (aiSheetAdId) {
          setAiSheetAdId(null);
        } else if (folderSheetAdId) {
          setFolderSheetAdId(null);
        } else {
          handleSafeClose();
        }
        return;
      }
      if (folderSheetAdId || aiSheetAdId || dmShareAdId) return;

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const root = scrollContainerRef.current;
        if (!root) return;
        const nextIdx =
          e.key === "ArrowDown"
            ? Math.min(feedAdsRef.current.length - 1, prevIndexRef.current + 1)
            : Math.max(0, prevIndexRef.current - 1);
        const target = root.querySelector<HTMLElement>(
          `[data-reel-index="${nextIdx}"]`
        );
        target?.scrollIntoView({ behavior: "smooth" });
      } else if (e.key === " ") {
        e.preventDefault();
        setIsPaused((prev) => !prev);
      } else if (e.key.toLowerCase() === "m") {
        setIsMuted((prev) => !prev);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [aiSheetAdId, dmShareAdId, folderSheetAdId, handleSafeClose, isPausedByModal]);

  const handleToggleFavoriteAction = useCallback(
    (ad: Ad) => {
      const nextFav = !ad.is_favorite;
      onToggleFavorite(ad.id, nextFav);
      if (nextFav) {
        recordSignal(ad, "like", true);
      }
    },
    [onToggleFavorite, recordSignal]
  );

  const handleDoubleTapLike = useCallback(
    (ad: Ad) => {
      if (!ad.is_favorite) {
        onToggleFavorite(ad.id, true);
      }
      recordSignal(ad, "like", true);
    },
    [onToggleFavorite, recordSignal]
  );

  const handleOpenSaveSheet = useCallback((ad: Ad) => {
    setFolderSheetAdId(ad.id);
  }, []);

  const handleOpenAiSheet = useCallback(
    (ad: Ad) => {
      recordSignal(ad, "inspect", true);
      setAiSheetAdId(ad.id);
    },
    [recordSignal]
  );

  const handleOpenDmSheet = useCallback(
    (ad: Ad) => {
      recordSignal(ad, "share", true);
      setDmShareAdId(ad.id);
    },
    [recordSignal]
  );

  const handleOpenAdAction = useCallback(
    (ad: Ad) => {
      recordSignal(ad, "inspect", true);
      onOpenAd(ad);
    },
    [onOpenAd, recordSignal]
  );

  const handleShareAdAction = useCallback(
    async (ad: Ad) => {
      recordSignal(ad, "share", true);
      const url = ad.source_url || ad.landing_page_url || window.location.href;
      try {
        if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
          await navigator.share({
            title: `${ad.brand_name} ad`,
            text: ad.extracted_hook || ad.headline || ad.brand_name,
            url,
          });
          return;
        }
        if (typeof navigator !== "undefined" && navigator.clipboard) {
          await navigator.clipboard.writeText(url);
          onToast?.("Link kopieret");
        }
      } catch {
        // Ignore user-cancelled share sheets
      }
    },
    [onToast, recordSignal]
  );

  const handleCreateQuickFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    onCreateBoard(trimmed);
    setNewFolderName("");
  };

  // Render a bounded number of snap slots. They grow in big steps, far below
  // the viewport and only after a swipe has settled.
  const visibleSlides = useMemo(
    () => feedAds.slice(0, slotLimit),
    [feedAds, slotLimit]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Flake Reels"
      className="fixed inset-0 z-[60] flex justify-center bg-black text-white select-none"
    >
      {/* Mobile edge-to-edge 100vw, Desktop centered phone stage (max-w-[440px]) */}
      <div className="relative h-[100dvh] w-full overflow-hidden bg-black lg:max-w-[440px] lg:border-x lg:border-white/10">
        {/* TOP OVERLAY BAR: Close (left) · For you / Trending / New (center) · Mute (right) — fades out during 2x hold */}
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-[#18181B]/80 via-[#18181B]/30 to-transparent px-4 pb-6 transition-opacity duration-150 ${
            isFastForwardOverlay ? "opacity-0" : "opacity-100"
          }`}
          style={{
            paddingTop: "max(0.75rem, env(safe-area-inset-top))",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            {/* Close Button */}
            <button
              type="button"
              data-no-glass="true"
              onClick={handleSafeClose}
              aria-label="Luk Reels"
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#222226]/75 text-white backdrop-blur-xl transition-transform active:scale-90"
            >
              <X className="h-5 w-5 text-white" />
            </button>

            {/* Algorithm Tabs Pill */}
            <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#222226]/75 px-1.5 py-1 backdrop-blur-xl">
              {(
                [
                  { id: "for-you", label: "For you" },
                  { id: "trending", label: "Trending" },
                  { id: "new", label: "New" },
                ] as const
              ).map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-no-glass="true"
                    onClick={() => switchTab(tab.id)}
                    className={`relative rounded-full px-3 py-1.5 text-[13.5px] transition-colors ${
                      selected
                        ? "font-semibold text-white"
                        : "font-medium text-white/75 hover:text-white"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {selected && (
                      <span className="absolute inset-x-0 -bottom-0.5 mx-auto block h-[2.5px] w-5 rounded-full bg-white" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Mute / Unmute Button (sound ON by default; unlocks & persists iOS audio across swipes) */}
            <div className="relative flex flex-col items-end">
              <button
                type="button"
                data-no-glass="true"
                onClick={() => {
                  const nextMuted = autoplayMutedFallback ? false : !isMuted;
                  setIsMuted(nextMuted);
                  isMutedRef.current = nextMuted;
                  if (!nextMuted) {
                    setAutoplayMutedFallback(false);
                    primeVideosInGesture(true);
                  } else {
                    const videos =
                      scrollContainerRef.current?.querySelectorAll<HTMLVideoElement>("video") || [];
                    for (const vid of videos) {
                      vid.muted = true;
                    }
                  }
                }}
                aria-label={isMuted || autoplayMutedFallback ? "Slå lyd til" : "Slå lyd fra"}
                className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#222226]/75 text-white backdrop-blur-xl transition-transform active:scale-90"
              >
                {isMuted || autoplayMutedFallback ? (
                  <VolumeX className="h-4.5 w-4.5 text-white" />
                ) : (
                  <Volume2 className="h-4.5 w-4.5 text-white" />
                )}
              </button>
              {autoplayMutedFallback && !isMuted && (
                <button
                  type="button"
                  data-no-glass="true"
                  onClick={() => {
                    setAutoplayMutedFallback(false);
                    primeVideosInGesture(true);
                  }}
                  className="pointer-events-auto mt-1.5 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[10.5px] font-semibold text-white backdrop-blur-md active:scale-95"
                >
                  Tryk for lyd
                </button>
              )}
            </div>
          </div>
        </div>

        {/* VERTICAL SNAP SCROLL CONTAINER */}
        {visibleSlides.length > 0 ? (
          <div
            ref={scrollContainerRef}
            className="no-scrollbar reel-scroll-container h-full w-full overflow-y-scroll"
          >
            {visibleSlides.map((ad, idx) => {
              const delta = idx - activeIndex;
              // Snap wrappers are keyed by POSITION, never by ad: a rerank or removal
              // only swaps the contents, the DOM nodes never move. Moving snap
              // targets makes iOS re-snap to a stale index (the "jumps back up" bug).
              if (delta < -2 || delta > 4) {
                // Same element type as the mounted branch below, so React reuses
                // the DOM node instead of replacing the snap target.
                return (
                  <div
                    key={idx}
                    data-reel-index={idx}
                    className="reel-snap-item h-full w-full shrink-0 snap-start snap-always bg-black"
                  />
                );
              }
              // Read RAM blob cache for this slide (re-evaluated when bufferVersion ticks)
              void bufferVersion;
              const slideVideoUrl = getSlideVideoUrl(ad);
              const blobUrl = slideVideoUrl ? getBufferedVideoUrl(slideVideoUrl) : null;

              // Zero bandwidth starvation:
              // - Active (0) always mounts with auto
              // - Next (+1) mounts with auto if in RAM blob, else metadata only
              // - +2/+3/-1 mount ONLY when already buffered in RAM as blob: URLs
              const shouldMountVideo = isConstrained
                ? delta === 0 || delta === 1
                : delta === 0 || delta === 1 || (delta >= -1 && delta <= 3 && Boolean(blobUrl));
              const preloadMode: "auto" | "metadata" | "none" = isConstrained
                ? delta === 0
                  ? "auto"
                  : "metadata"
                : delta === 0
                  ? "auto"
                  : delta === 1
                    ? blobUrl
                      ? "auto"
                      : "metadata"
                    : delta === 2 || delta === 3
                      ? "auto"
                      : delta === -1
                        ? "metadata"
                        : "none";
              return (
              <div
                key={idx}
                data-reel-index={idx}
                className="reel-snap-item h-full w-full shrink-0 snap-start snap-always bg-black"
              >
              <ReelSlide
                key={ad.id}
                ad={ad}
                brand={brandById.get(ad.brand_id)}
                rankMeta={rankIndex.get(ad.id)}
                index={idx}
                isActive={idx === activeIndex}
                shouldMountVideo={shouldMountVideo}
                preloadMode={preloadMode}
                bufferedBlobUrl={blobUrl}
                signedVersion={signedVersion}
                isMuted={isMuted}
                isPaused={isPaused}
                isPausedByOverlay={
                  isPausedByModal ||
                  Boolean(folderSheetAd) ||
                  Boolean(aiSheetAd) ||
                  Boolean(dmShareAd)
                }
                onAutoplayMutedFallback={setAutoplayMutedFallback}
                onTogglePlayPause={handleTogglePlayPause}
                onDoubleTapLike={handleDoubleTapLike}
                onFastForwardChange={setIsFastForwardOverlay}
                onToggleFavorite={handleToggleFavoriteAction}
                onOpenSaveSheet={handleOpenSaveSheet}
                onOpenAiSheet={handleOpenAiSheet}
                onOpenDmSheet={handleOpenDmSheet}
                onOpenAd={handleOpenAdAction}
                onOpenBrand={onOpenBrand}
                onProgress={handleSlideProgress}
                onMediaReady={handleSlideReady}
              />
              </div>
              );
            })}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white/75">
            <p className="font-display text-base font-semibold text-white">
              Ingen videoannoncer fundet
            </p>
            <button
              type="button"
              data-no-glass="true"
              onClick={handleSafeClose}
              className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white"
            >
              Tilbage til Ads
            </button>
          </div>
        )}

        {/* IN-REELS SAVE TO FOLDER BOTTOM SHEET */}
        {folderSheetAd &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-xs"
              onClick={() => setFolderSheetAdId(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="animate-sheet-up w-full rounded-t-[26px] border-t border-white/15 bg-[#0B0F1A] p-5 text-white shadow-2xl lg:max-w-[440px]"
                style={{
                  paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
                }}
              >
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <p className="font-display text-sm font-bold text-white">
                      Gem annonce i mappe
                    </p>
                    <p className="text-xs text-white/60">
                      {folderSheetAd.brand_name}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-no-glass="true"
                    onClick={() => setFolderSheetAdId(null)}
                    aria-label="Luk gem-menu"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white"
                  >
                    <X className="h-4 w-4 text-white" />
                  </button>
                </div>

                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {boards.length === 0 ? (
                    <p className="py-4 text-center text-xs text-white/55">
                      Opret din første mappe nedenfor for at gemme annoncen.
                    </p>
                  ) : (
                    flattenFoldersForPicker(boards).map(({ board, depth }) => {
                      const checked = folderSheetAd.board_ids.includes(board.id);
                      return (
                        <button
                          key={board.id}
                          type="button"
                          data-no-glass="true"
                          onClick={() => {
                            onToggleBoard(folderSheetAd.id, board.id);
                            if (!checked) {
                              recordSignal(folderSheetAd, "save", true);
                              onToast?.(`Gemt i ${board.name}`);
                            }
                          }}
                          style={depth > 0 ? { paddingLeft: `${14 + depth * 14}px` } : undefined}
                          className={`flex w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-sm transition-colors ${
                            checked
                              ? "border-white/30 bg-white/[0.12] text-white"
                              : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-white/[0.09]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {depth > 0 && (
                              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-white/45" />
                            )}
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: board.accent_color }}
                            />
                            <span className="truncate font-medium">{board.name}</span>
                          </span>
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                              checked
                                ? "border-white bg-white text-black"
                                : "border-white/25 text-transparent"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleCreateQuickFolder} className="mt-3.5 flex gap-2">
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Ny mappe..."
                    className="flex-1 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-[16px] text-white placeholder:text-white/45 focus:border-white/35 focus:outline-none sm:text-sm"
                  />
                  <button
                    type="submit"
                    data-no-glass="true"
                    className="inline-flex items-center gap-1 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-black active:scale-95"
                  >
                    <Plus className="h-3.5 w-3.5 text-black" />
                    Opret
                  </button>
                </form>
              </div>
            </div>,
            document.body
          )}

        {/* WHY THIS AD WORKED — AI ANALYSIS ONLY SLIDE-UP SHEET */}
        {aiSheetAd &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 backdrop-blur-xs"
              onClick={() => setAiSheetAdId(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Why this ad worked"
                onClick={(e) => e.stopPropagation()}
                className="animate-sheet-up flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[26px] border-t border-[#E6E9F0] bg-[#F7F8FB] text-[#0F172A] shadow-2xl lg:max-w-[440px]"
              >
                <div className="flex justify-center pt-2.5">
                  <span className="h-1 w-10 rounded-full bg-[#CBD5E1]" />
                </div>

                <div className="flex items-center justify-between border-b border-[#ECEFF5] px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0027eb]/[0.08] text-[#0027eb]">
                      <Sparkle className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate font-display text-[15px] font-bold text-[#0F172A]">
                        Why this ad worked
                      </h2>
                      <p className="truncate text-[11.5px] text-[#64748B]">
                        {aiSheetAd.brand_name}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-no-glass="true"
                    onClick={() => setAiSheetAdId(null)}
                    aria-label="Luk AI-analyse"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EEF1F6] text-[#475569] hover:bg-[#E2E6EF]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div
                  className="workspace-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-4"
                  style={{
                    paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
                  }}
                >
                  <AiAnalysisPanel ad={aiSheetAd} onUpdateAd={onUpdateAd} />
                </div>
              </div>
            </div>,
            document.body
          )}

        {/* IN-REELS DM SHARE TO COLLEAGUE SHEET */}
        {dmShareAd && (
          <ShareToColleagueSheet
            open
            ad={dmShareAd}
            theme="dark"
            onClose={() => setDmShareAdId(null)}
            onSent={(name) => onToast?.(`Sendt til ${name}`)}
            onCopyLink={() => {
              const url =
                dmShareAd.source_url ||
                dmShareAd.landing_page_url ||
                window.location.href;
              void navigator.clipboard?.writeText(url);
            }}
            onExternalShare={() => {
              void handleShareAdAction(dmShareAd);
            }}
          />
        )}
      </div>
    </div>
  );
}
