"use client";

import React, {
  startTransition,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  FastForward,
  Heart,
  Info,
  Play,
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
import { getActiveDays, isVideoMediaUrl } from "@/lib/url-parser";
import { ReelsAiSheet, ReelsSaveSheet } from "./ReelsSheets";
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
// Prewarm: builds the opening Shorts feed while idle and warms Cloudflare edge
// & HTTP cache for the first 8 slides before the user taps Shorts.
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

function collectOpeningAds(ads: Ad[], ids: string[], count = 8): Ad[] {
  const byId = new Map(ads.map((a) => [a.id, a]));
  const first: Ad[] = [];
  for (const id of ids.slice(0, count)) {
    const a = byId.get(id);
    if (a) first.push(a);
  }
  return first;
}

export function prewarmReels(
  ads: Ad[],
  brands: Brand[],
  rankIndex: Map<string, AdRankingMeta>,
  businessProfile?: ReelsBusinessProfile | null
): void {
  if (typeof window === "undefined" || ads.length === 0) return;
  const prev = prewarmedReelsFeed;
  if (
    prev &&
    prev.ads === ads &&
    prev.brands === brands &&
    prev.rankIndex === rankIndex
  ) {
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
  prewarmReelsStart(collectOpeningAds(ads, next.ids, 8), resolveFastMediaUrl);

  // Warm semantic DNA scores in the background and prewarm the newly ranked top slides
  void fetchSemanticScores(next.profile, resolvedBusiness).then((scores) => {
    if (Object.keys(scores).length > 0 && prewarmedReelsFeed === next) {
      const updated = computeReelsStart(
        ads,
        brands,
        rankIndex,
        resolvedBusiness,
        scores
      );
      prewarmedReelsFeed = updated;
      prewarmReelsStart(
        collectOpeningAds(ads, updated.ids, 8),
        resolveFastMediaUrl
      );
    }
  });
}

export interface AdReelsHandle {
  openFromGesture: () => void;
  refreshCurrentTab: () => void;
}

interface AdReelsViewProps {
  ads: Ad[];
  brands: Brand[];
  boards: Board[];
  rankIndex: Map<string, AdRankingMeta>;
  businessProfile?: ReelsBusinessProfile | null;
  isOpen?: boolean;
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

const SLOT_STEP = 120;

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

function toR2MediaProxyUrl(url?: string | null, nonce = 0): string | null {
  const key = extractR2KeyFromUrl(url);
  if (!key) return null;
  return `/api/r2-media?key=${encodeURIComponent(key)}${nonce > 0 ? `&r=${nonce}` : ""}`;
}

function resolveFastMediaUrl(url?: string | null): string | null {
  const clean = (url || "").trim();
  return clean ? rewriteLegacyMediaHost(clean) : null;
}

function withFirstFrameFragment(url: string): string {
  return url.includes("#") ? url : `${url}#t=0.001`;
}

function buildVideoSources(mediaUrl: string, nonce: number): string[] {
  const list: string[] = [];
  const push = (u?: string | null) => {
    if (!u) return;
    const fragmented = withFirstFrameFragment(u);
    if (!list.includes(fragmented)) list.push(fragmented);
  };
  const canonicalUrl = resolveFastMediaUrl(mediaUrl) || mediaUrl;
  const bust = (u: string) =>
    nonce > 0 ? `${u}${u.includes("?") ? "&" : "?"}r=${nonce}` : u;
  push(bust(canonicalUrl));
  push(toR2MediaProxyUrl(canonicalUrl, nonce));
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
  const slide = carousel
    ? carousel[Math.min(slideIdx, carousel.length - 1)]
    : null;

  const raw: string[] = [];
  const pushUnique = (url?: string | null) => {
    const clean = resolveFastMediaUrl(url);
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

  const candidates: string[] = [];
  for (const url of raw) {
    candidates.push(url);
    const r2Poster = toR2MediaProxyUrl(url);
    if (r2Poster) candidates.push(r2Poster);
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
}

const ReelSlide = React.memo(function ReelSlide({
  ad,
  brand,
  rankMeta,
  isActive,
  shouldMountVideo,
  preloadMode,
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
}: ReelSlideProps) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoRetry, setVideoRetry] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [posterCandidateIdx, setPosterCandidateIdx] = useState(0);
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [isTallMedia, setIsTallMedia] = useState(ad.aspect_ratio !== "1:1");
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
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);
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

  const carousel =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
      ? ad.carousel_cards
      : null;
  const safeSlideIdx = carousel ? Math.min(slideIdx, carousel.length - 1) : 0;
  const activeSlide = carousel ? carousel[safeSlideIdx] : null;
  const activeMediaUrl = activeSlide ? activeSlide.media_url : ad.media_url;
  const isVideoSlide = isVideoMediaUrl(activeMediaUrl);
  const isVideo = isVideoSlide && !videoFailed;

  const posterCandidates = useMemo(
    () => getPosterCandidates(ad, safeSlideIdx),
    [ad, safeSlideIdx]
  );
  const posterUrl =
    posterCandidateIdx < posterCandidates.length
      ? posterCandidates[posterCandidateIdx]
      : "";
  const posterExhausted = posterCandidateIdx >= posterCandidates.length;

  const videoSources = useMemo(
    () =>
      activeMediaUrl && isVideoSlide
        ? buildVideoSources(activeMediaUrl, reloadNonce)
        : [],
    [activeMediaUrl, isVideoSlide, reloadNonce]
  );
  const effectiveVideoUrl =
    videoSources[Math.min(videoRetry, Math.max(0, videoSources.length - 1))] ||
    "";
  const currentVideoKey =
    isVideo && shouldMountVideo && effectiveVideoUrl
      ? `${ad.id}:${safeSlideIdx}:${reloadNonce}:${videoRetry}`
      : "";
  const videoReady = Boolean(currentVideoKey) && readyKey === currentVideoKey;

  const markVideoReady = useCallback(() => {
    if (!currentVideoKey) return;
    setReadyKey((prev) => (prev === currentVideoKey ? prev : currentVideoKey));
  }, [currentVideoKey]);

  // Abort detached <video> downloads cleanly on unmount without touching GPU frames while mounted
  const attachVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (!el) return;
    return () => {
      if (videoRef.current === el) videoRef.current = null;
      window.setTimeout(() => {
        if (el.isConnected) return;
        setReadyKey(null);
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

  // Sync active slide playback, persistent mute state, and keep GPU frames intact on pause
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
      if (vid.dataset.priming !== "1") {
        vid.muted = true;
        vid.pause();
      }
      return;
    }

    delete vid.dataset.priming;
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
      if (
        vid.ended ||
        (Number.isFinite(vid.duration) &&
          vid.duration > 0 &&
          vid.currentTime >= vid.duration - 0.15)
      ) {
        try {
          vid.currentTime = 0;
        } catch {
          // ignore seek errors
        }
      }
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
              vid.muted = true;
              onAutoplayMutedFallback(true);
              vid.play().catch(() => {});
              cleanupTouchRetry();
              retryOnTouch = () => {
                if (!isMuted) {
                  vid.muted = false;
                  vid
                    .play()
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
      queueMicrotask(markVideoReady);
      attemptPlay();
      return cleanupTouchRetry;
    }

    const onCanPlay = () => {
      markVideoReady();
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
    markVideoReady,
    onAutoplayMutedFallback,
  ]);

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

  // Silent stall recovery: only switches to proxy fallback if network stalls >5s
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
    if (Date.now() < suppressNextClickUntilRef.current) return;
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
    if (!track || !vid || !Number.isFinite(vid.duration) || vid.duration <= 0) {
      return;
    }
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

  const hardRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setReloadNonce((n) => n + 1);
    setPosterCandidateIdx(0);
    setPosterLoaded(false);
    setVideoFailed(false);
    setVideoRetry(0);
    setReadyKey(null);
  }, []);

  const stepCarousel = (delta: number) => {
    if (!carousel) return;
    setVideoFailed(false);
    setVideoRetry(0);
    setReadyKey(null);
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
            if (
              typeof navigator !== "undefined" &&
              typeof navigator.vibrate === "function"
            ) {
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
        {/* Lightweight ambient vignette for square / landscape ads */}
        {isActive && !isTallMedia && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(255,255,255,0.06)_0%,rgba(0,0,0,0.92)_75%)]"
          />
        )}

        {/* Underlying Video (always opacity-100 at z-[1] so iOS WebKit hardware-composites frame 0 with zero blink) */}
        {isVideo && shouldMountVideo && effectiveVideoUrl ? (
          <video
            ref={attachVideoRef}
            key={currentVideoKey}
            src={effectiveVideoUrl}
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
            onLoadedData={markVideoReady}
            onCanPlay={markVideoReady}
            onPlaying={markVideoReady}
            onProgress={() => {
              lastNetProgressAtRef.current = performance.now();
            }}
            onError={() => {
              if (retryTimerRef.current !== null) {
                window.clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
              }
              const maxRetry = Math.max(0, videoSources.length - 1);
              if (videoRetry < maxRetry) {
                retryTimerRef.current = window.setTimeout(() => {
                  retryTimerRef.current = null;
                  setReadyKey(null);
                  setVideoRetry((r) => (r < maxRetry ? r + 1 : r));
                }, 200);
              } else if (!autoRecoveredRef.current) {
                autoRecoveredRef.current = true;
                retryTimerRef.current = window.setTimeout(() => {
                  retryTimerRef.current = null;
                  hardRetry();
                }, 600);
              } else {
                setVideoFailed(true);
              }
            }}
            className={`relative z-[1] opacity-100 ${
              isTallMedia
                ? "h-full w-full object-cover"
                : "max-h-[82dvh] w-full object-contain"
            }`}
          />
        ) : null}

        {/* Poster Overlay (z-[2] on top of video until frame 0 decodes, then fades out cleanly) */}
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
                ? "pointer-events-none absolute inset-0 z-[2] m-auto"
                : "relative z-[2]"
            } ${
              posterLoaded && !(videoReady && isVideo && shouldMountVideo)
                ? "opacity-100"
                : "opacity-0"
            } transition-opacity duration-100 ${
              isTallMedia
                ? "h-full w-full object-cover"
                : "max-h-[82dvh] w-full object-contain"
            }`}
          />
        )}

        {/* Failure overlay (only shown if all video/poster sources genuinely fail) */}
        {(videoFailed || (!isVideoSlide && posterExhausted)) && (
          <div className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center px-6">
            <div className="pointer-events-auto flex max-w-[260px] flex-col items-center gap-2.5 rounded-2xl bg-black/70 px-5 py-4 text-center">
              {!posterLoaded && (
                <span className="line-clamp-3 text-[13px] font-medium text-white/90">
                  {ad.headline || ad.brand_name}
                </span>
              )}
              <span className="text-[12px] text-white/70">
                {isVideoSlide
                  ? "Videoen kunne ikke indlæses"
                  : "Billedet kunne ikke indlæses"}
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

        {/* Center Play Indicator when Paused */}
        {isActive && isPaused && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white shadow-xl backdrop-blur-md">
              <Play className="ml-0.5 h-6 w-6 fill-white text-white" />
            </div>
          </div>
        )}

        {/* Clean 2x Speed Pill Indicator */}
        {isActive && isFastForwarding && !isPaused && !isPausedByOverlay && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+78px)] z-30 flex justify-center lg:bottom-10">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-lg backdrop-blur-md">
              <FastForward className="h-3.5 w-3.5 fill-white text-white" />
              <span>2x speed</span>
            </span>
          </div>
        )}

        {/* Double-Tap Heart Burst */}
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

      {/* Carousel Controls */}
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

      {/* Right Vertical Action Stack */}
      <div
        className={`absolute right-3 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+72px)] z-20 flex flex-col items-center gap-3.5 transition-opacity duration-150 lg:bottom-8 lg:right-3.5 lg:gap-5 ${
          isFastForwarding ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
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

      {/* Bottom-Left Metadata Overlay */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/82 via-black/32 to-transparent pb-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+84px)] pt-20 transition-opacity duration-150 lg:pb-9 ${
          isFastForwarding ? "opacity-0" : "opacity-100"
        }`}
      >
        <div className="pl-4 pr-[4.5rem]">
          {/* Why this ad worked — Single-star Sparkle Pill Above Brand Name */}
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

          {/* Brand Row */}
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
                    style={{
                      backgroundColor: ad.brand_avatar_color || "#0F172A",
                    }}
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

      {/* Playtime / Scrub Progress Bar */}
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
            <div
              ref={progressBarRef}
              className="h-full w-full origin-left bg-white will-change-transform"
              style={{ transform: "scaleX(0)" }}
            />
          </div>
        </div>
      )}
    </article>
  );
});

export const AdReelsView = React.forwardRef<AdReelsHandle, AdReelsViewProps>(
  function AdReelsView(
    {
      ads,
      brands,
      boards,
      rankIndex,
      businessProfile,
      isOpen = true,
      isPausedByModal = false,
      onClose,
      onOpenAd,
      onOpenBrand,
      onUpdateAd,
      onToggleFavorite,
      onToggleBoard,
      onCreateBoard,
      onToast,
    },
    ref
  ) {
  const [activeTab, setActiveTab] = useState<ReelsTab>("for-you");
  const [activeIndex, setActiveIndex] = useState(0);
  const [isConstrained] = useState<boolean>(() => isConstrainedNetwork());
  const [isMuted, setIsMuted] = useState(false);
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState(false);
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
    return {
      initialProfile: start.profile,
      initialIds: start.ids,
      initialSeed: start.seed,
    };
  });

  const sessionSeedRef = useRef<number>(initialSeed);
  const tasteProfileRef = useRef<ReelsTasteProfile>(initialProfile);

  const [feedOrderIds, setFeedOrderIds] = useState<string[]>(initialIds);
  const [slotLimit, setSlotLimit] = useState(SLOT_STEP);

  const feedAds = useMemo(() => {
    const resolved: Ad[] = [];
    const seen = new Set<string>();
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
  }, [feedOrderIds, adsById, ads, activeTab]);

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

  const primeVideoElement = useCallback((vid: HTMLVideoElement | null) => {
    if (!vid) return;
    if (
      (vid.readyState >= 2 && vid.dataset.audioUnlocked === "1") ||
      vid.dataset.priming === "1"
    ) {
      return;
    }
    vid.dataset.priming = "1";
    vid.muted = true;
    const p = vid.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        vid.dataset.audioUnlocked = "1";
        const nowActive =
          vid.closest("article")?.getAttribute("data-reel-active") === "true";
        if (vid.dataset.priming === "1" && !nowActive) {
          vid.pause();
          try {
            vid.currentTime = 0;
          } catch {
            // ignore seek errors
          }
          delete vid.dataset.priming;
        } else {
          delete vid.dataset.priming;
          if (nowActive && !isMutedRef.current && !isPausedRef.current) {
            vid.muted = false;
          } else {
            vid.pause();
          }
        }
      }).catch(() => {
        delete vid.dataset.priming;
      });
    } else {
      delete vid.dataset.priming;
    }
  }, []);

  const primeVideosInGesture = useCallback(
    (wantUnmuted: boolean) => {
      if (!wantUnmuted) return;
      const root = scrollContainerRef.current;
      if (!root) return;
      const videos = Array.from(
        root.querySelectorAll<HTMLVideoElement>("video")
      );
      for (const vid of videos) {
        const isSlideActive =
          vid.closest("article")?.getAttribute("data-reel-active") === "true";
        if (isSlideActive) {
          delete vid.dataset.priming;
          vid.muted = false;
          if (!isPausedRef.current) {
            const p = vid.play();
            if (p && typeof p.then === "function") {
              p.then(() => {
                vid.dataset.audioUnlocked = "1";
              }).catch(() => {});
            }
          }
        } else {
          primeVideoElement(vid);
        }
      }
    },
    [primeVideoElement]
  );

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
    };
  }, [releaseAllVideos]);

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

      if (
        type === "like" ||
        type === "save" ||
        type === "inspect" ||
        type === "share"
      ) {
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
        if (
          type === "like" ||
          type === "save" ||
          interactionsSinceSemanticRef.current >= 6
        ) {
          interactionsSinceSemanticRef.current = 0;
          void fetchSemanticScores(
            nextProfile,
            resolvedBusinessProfile,
            true
          ).then((scores) => {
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
          });
        }
      }
    },
    [
      activeTab,
      brandById,
      brands,
      rankIndex,
      applyFeedOrder,
      resolvedBusinessProfile,
    ]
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

  useEffect(() => {
    let active = true;
    void fetchSemanticScores(
      tasteProfileRef.current,
      resolvedBusinessProfile
    ).then((scores) => {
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
    });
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
    onClose();
  }, [flushDwellForIndex, onClose]);

  const wasOpenRef = useRef(isOpen);
  useEffect(() => {
    const prevOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (prevOpen === isOpen) return;

    if (isOpen) {
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;
      const root = scrollContainerRef.current;
      if (root && root.clientHeight > 0) {
        const expectedTop = prevIndexRef.current * root.clientHeight;
        if (Math.abs(root.scrollTop - expectedTop) > 8) {
          root.scrollTop = expectedTop;
        }
      }
    } else {
      flushDwellForIndex(prevIndexRef.current, true);
      const videos =
        scrollContainerRef.current?.querySelectorAll<HTMLVideoElement>("video") ||
        [];
      for (const vid of videos) {
        vid.muted = true;
        vid.pause();
      }
    }
  }, [isOpen, flushDwellForIndex]);

  const refreshTabFeed = useCallback(
    (tab: ReelsTab) => {
      if (rerankTimerRef.current !== null) {
        window.clearTimeout(rerankTimerRef.current);
        rerankTimerRef.current = null;
      }

      const nextSeed = Math.floor(Math.random() * 1_000_000) + 1;
      sessionSeedRef.current = nextSeed;

      const rebuilt = buildReelsFeed({
        tab,
        ads,
        brands,
        rankIndex,
        profile: tasteProfileRef.current,
        sessionSeed: nextSeed,
        sessionSeenIds: sessionSeenIdsRef.current,
        businessProfile: resolvedBusinessProfile,
        semanticScores: semanticScoresRef.current,
      });

      setActiveTab(tab);
      pendingFeedOrderRef.current = null;
      setFeedOrderIds(rebuilt.map((a) => a.id));
      setSlotLimit(SLOT_STEP);
      setActiveIndex(0);
      setIsPaused(false);
      prevIndexRef.current = 0;
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;

      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: "auto" });
      }
    },
    [ads, brands, rankIndex, resolvedBusinessProfile]
  );

  const switchTab = useCallback(
    (tab: ReelsTab) => {
      if (tab !== activeTab) {
        flushDwellForIndex(prevIndexRef.current);
      }
      refreshTabFeed(tab);
    },
    [activeTab, flushDwellForIndex, refreshTabFeed]
  );

  useImperativeHandle(
    ref,
    () => ({
      openFromGesture: () => {
        const root = scrollContainerRef.current;
        if (!root) return;
        const curIdx = prevIndexRef.current;
        const activeVid = root.querySelector<HTMLVideoElement>(
          `[data-reel-index="${curIdx}"] video`
        );
        if (activeVid && !isPausedRef.current) {
          delete activeVid.dataset.priming;
          activeVid.muted = isMutedRef.current;
          const p = activeVid.play();
          if (p && typeof p.then === "function") {
            p.then(() => {
              if (!activeVid.muted) {
                activeVid.dataset.audioUnlocked = "1";
                setAutoplayMutedFallback(false);
              }
            }).catch((err: unknown) => {
              const name = (err as { name?: string })?.name;
              if (name === "NotAllowedError" && !activeVid.muted) {
                activeVid.muted = true;
                setAutoplayMutedFallback(true);
                activeVid.play().catch(() => {});
              }
            });
          }
        }
        for (const offset of [1, 2]) {
          const upcoming = root.querySelector<HTMLVideoElement>(
            `[data-reel-index="${curIdx + offset}"] video`
          );
          primeVideoElement(upcoming);
        }
      },
      refreshCurrentTab: () => {
        refreshTabFeed(activeTab);
      },
    }),
    [activeTab, primeVideoElement, refreshTabFeed]
  );

  useEffect(() => {
    if (!isOpen) return;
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
  }, [isOpen]);

  const commitSlideTransition = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(
        0,
        Math.min(feedAdsRef.current.length - 1, nextIdx)
      );
      if (clamped === prevIndexRef.current) return;
      flushDwellForIndex(prevIndexRef.current);
      prevIndexRef.current = clamped;
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;
      setIsPaused(false);
      setActiveIndex(clamped);
      setSlotLimit((prev) =>
        clamped >= prev - 40 ? prev + SLOT_STEP : prev
      );
    },
    [flushDwellForIndex]
  );

  const hasSlides = feedAds.length > 0;

  // Continuous zero-delay scroll engine:
  // - Immediately mutes/pauses departing video on >18% swipe
  // - Immediately starts incoming video when within 40% of snap
  // - Live-shifts activeIndex & [-2, +3] <video> window without waiting for scrollend
  // - Gesture-primes +1 and +2 on touchstart/touchend for instant iOS Safari decode
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;

    let rafId: number | null = null;
    let settleTimer: number | null = null;
    let touching = false;

    const handleSwipePlayback = (exactIdx: number) => {
      const curIdx = prevIndexRef.current;
      if (Math.abs(exactIdx - curIdx) > 0.18) {
        const departingVideo = root.querySelector<HTMLVideoElement>(
          `[data-reel-index="${curIdx}"] video`
        );
        if (departingVideo && (!departingVideo.muted || !departingVideo.paused)) {
          departingVideo.muted = true;
          departingVideo.pause();
        }
      }

      const maxIdx = Math.max(0, feedAdsRef.current.length - 1);
      const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(exactIdx)));
      const distToSnap = Math.abs(exactIdx - nearestIdx);

      if (nearestIdx !== curIdx && distToSnap < 0.4 && !isPausedRef.current) {
        const incomingVid = root.querySelector<HTMLVideoElement>(
          `[data-reel-index="${nearestIdx}"] video`
        );
        if (incomingVid && incomingVid.paused) {
          delete incomingVid.dataset.priming;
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

      if (nearestIdx !== curIdx && distToSnap < 0.35) {
        commitSlideTransition(nearestIdx);
      }
    };

    const finalizeSettle = () => {
      settleTimer = null;
      if (touching) return;
      const slideHeight = root.clientHeight;
      if (slideHeight > 0) {
        const maxIdx = Math.max(0, feedAdsRef.current.length - 1);
        const nearestIdx = Math.max(
          0,
          Math.min(maxIdx, Math.round(root.scrollTop / slideHeight))
        );
        commitSlideTransition(nearestIdx);
      }
      isScrollingRef.current = false;
      if (pendingFeedOrderRef.current) {
        const ids = pendingFeedOrderRef.current;
        pendingFeedOrderRef.current = null;
        setFeedOrderIds(ids);
      }
    };

    const armSettle = (delay: number) => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(finalizeSettle, delay);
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
      armSettle(80);
    };

    const primeUpcoming = () => {
      const slideHeight = root.clientHeight;
      const baseIdx =
        slideHeight > 0
          ? Math.round(root.scrollTop / slideHeight)
          : prevIndexRef.current;
      for (const offset of [1, 2]) {
        const vid = root.querySelector<HTMLVideoElement>(
          `[data-reel-index="${baseIdx + offset}"] video`
        );
        primeVideoElement(vid);
      }
    };

    const handleTouchStart = () => {
      touching = true;
      primeUpcoming();
    };
    const handleTouchEnd = () => {
      touching = false;
      primeUpcoming();
      if (isScrollingRef.current) armSettle(80);
    };

    root.addEventListener("scroll", handleScroll, { passive: true });
    root.addEventListener("scrollend", finalizeSettle, { passive: true });
    root.addEventListener("touchstart", handleTouchStart, { passive: true });
    root.addEventListener("touchend", handleTouchEnd, { passive: true });
    root.addEventListener("touchcancel", handleTouchEnd, { passive: true });
    return () => {
      root.removeEventListener("scroll", handleScroll);
      root.removeEventListener("scrollend", finalizeSettle);
      root.removeEventListener("touchstart", handleTouchStart);
      root.removeEventListener("touchend", handleTouchEnd);
      root.removeEventListener("touchcancel", handleTouchEnd);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      isScrollingRef.current = false;
    };
  }, [commitSlideTransition, hasSlides, primeVideoElement]);

  // Preload upcoming posters (+1..+10) and warm 384KB video headers (+4..+8)
  useEffect(() => {
    preloadReelsWindow(feedAds, activeIndex, 10, 5, resolveFastMediaUrl);
  }, [feedAds, activeIndex]);

  const handleTogglePlayPause = useCallback(() => {
    setIsPaused((p) => !p);
  }, []);

  const handleSlideProgress = useCallback((ratio: number) => {
    if (ratio > activeVideoProgressRef.current) {
      activeVideoProgressRef.current = ratio;
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isOpen || isPausedByModal) return;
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
  }, [
    aiSheetAdId,
    dmShareAdId,
    folderSheetAdId,
    handleSafeClose,
    isOpen,
    isPausedByModal,
  ]);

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
        if (
          typeof navigator !== "undefined" &&
          typeof navigator.share === "function"
        ) {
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

  const visibleSlides = useMemo(
    () => feedAds.slice(0, slotLimit),
    [feedAds, slotLimit]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-hidden={!isOpen}
      aria-label="Flake Reels"
      className={`fixed inset-0 flex justify-center bg-black text-white select-none ${
        isOpen
          ? "z-[60] visible opacity-100 pointer-events-auto"
          : "-z-10 invisible opacity-0 pointer-events-none"
      }`}
    >
      <div className="relative h-[100dvh] w-full overflow-hidden bg-black lg:max-w-[440px] lg:border-x lg:border-white/10">
        {/* TOP OVERLAY BAR */}
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-[#18181B]/80 via-[#18181B]/30 to-transparent px-4 pb-6 transition-opacity duration-150 ${
            isFastForwardOverlay ? "opacity-0" : "opacity-100"
          }`}
          style={{
            paddingTop: "max(0.75rem, env(safe-area-inset-top))",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-no-glass="true"
              onClick={handleSafeClose}
              aria-label="Luk Reels"
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#222226]/75 text-white backdrop-blur-xl transition-transform active:scale-90"
            >
              <X className="h-5 w-5 text-white" />
            </button>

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
                      scrollContainerRef.current?.querySelectorAll<HTMLVideoElement>(
                        "video"
                      ) || [];
                    for (const vid of videos) {
                      vid.muted = true;
                    }
                  }
                }}
                aria-label={
                  isMuted || autoplayMutedFallback
                    ? "Slå lyd til"
                    : "Slå lyd fra"
                }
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
              if (delta < -2 || delta > 5) {
                return (
                  <div
                    key={idx}
                    data-reel-index={idx}
                    className="reel-snap-item h-full w-full shrink-0 snap-start snap-always bg-black"
                  />
                );
              }
              const shouldMountVideo = isConstrained
                ? delta >= -1 && delta <= 1
                : isOpen
                  ? delta >= -2 && delta <= 3
                  : delta >= -1 && delta <= 2;
              const preloadMode: "auto" | "metadata" | "none" = isConstrained
                ? delta === 0
                  ? "auto"
                  : "metadata"
                : shouldMountVideo
                  ? "auto"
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
                    isMuted={isMuted}
                    isPaused={isPaused}
                    isPausedByOverlay={
                      !isOpen ||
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

        {isOpen && folderSheetAd && (
          <ReelsSaveSheet
            ad={folderSheetAd}
            boards={boards}
            newFolderName={newFolderName}
            onNewFolderNameChange={setNewFolderName}
            onCreateFolder={handleCreateQuickFolder}
            onToggleBoard={(adId, boardId) => {
              const wasChecked = folderSheetAd.board_ids.includes(boardId);
              onToggleBoard(adId, boardId);
              if (!wasChecked) {
                recordSignal(folderSheetAd, "save", true);
              }
            }}
            onSavedToast={onToast}
            onClose={() => setFolderSheetAdId(null)}
          />
        )}

        {isOpen && aiSheetAd && (
          <ReelsAiSheet
            ad={aiSheetAd}
            onUpdateAd={onUpdateAd}
            onClose={() => setAiSheetAdId(null)}
          />
        )}

        {isOpen && dmShareAd && (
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
});
