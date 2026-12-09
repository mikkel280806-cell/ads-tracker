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
  Pause,
  Plus,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { AdRankingMeta } from "@/lib/ad-ranking";
import { isConstrainedNetwork, preloadReelsWindow } from "@/lib/media-preloader";
import {
  buildReelsFeed,
  isAdAllowedInReelsTab,
  loadTasteProfile,
  recordReelsInteraction,
  rerankUpcomingReels,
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

interface AdReelsViewProps {
  ads: Ad[];
  brands: Brand[];
  boards: Board[];
  rankIndex: Map<string, AdRankingMeta>;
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

const INITIAL_WINDOW = 24;
const WINDOW_STEP = 24;

function formatCompactCount(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return "1.2K";
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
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

  // Interleave direct URLs with same-origin /api/media-proxy fallbacks so transient
  // cross-origin / mobile HTTP2 hiccups recover automatically instead of showing [?].
  const candidates: string[] = [];
  for (const url of raw) {
    candidates.push(url);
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
  onTogglePlayPause: () => void;
  onDoubleTapLike: (ad: Ad) => void;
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
  isMuted,
  isPaused,
  isPausedByOverlay,
  onTogglePlayPause,
  onDoubleTapLike,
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
  const [videoReady, setVideoReady] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [posterCandidateIdx, setPosterCandidateIdx] = useState(0);
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [isTallMedia, setIsTallMedia] = useState(ad.aspect_ratio === "9:16");
  const [heartBurst, setHeartBurst] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [isFastForwarding, setIsFastForwarding] = useState(false);

  const resolvedLogoUrl = (brand?.logo_url || ad.brand_logo_url || "").trim();
  const canShowLogo =
    Boolean(resolvedLogoUrl) &&
    !resolvedLogoUrl.startsWith("data:,") &&
    !logoFailed;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);
  const reportedReadyRef = useRef(false);
  const lastTapAtRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const heartBurstTimerRef = useRef<number | null>(null);
  const hold2xTimerRef = useRef<number | null>(null);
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
  }, []);

  const carousel =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length >= 2
      ? ad.carousel_cards
      : null;
  const safeSlideIdx = carousel ? Math.min(slideIdx, carousel.length - 1) : 0;
  const activeSlide = carousel ? carousel[safeSlideIdx] : null;
  const activeMediaUrl = activeSlide ? activeSlide.media_url : ad.media_url;
  const isVideo = isVideoMediaUrl(activeMediaUrl) && !videoFailed;
  const posterCandidates = useMemo(
    () => getPosterCandidates(ad, safeSlideIdx),
    [ad, safeSlideIdx]
  );
  const posterUrl =
    posterCandidateIdx < posterCandidates.length
      ? posterCandidates[posterCandidateIdx]
      : "";
  const effectiveVideoUrl =
    videoRetry > 0 && activeMediaUrl
      ? `${activeMediaUrl}${activeMediaUrl.includes("?") ? "&" : "?"}r=${videoRetry}`
      : activeMediaUrl;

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
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch((err: unknown) => {
          const name = (err as { name?: string })?.name;
          if (name === "NotAllowedError" && !vid.muted) {
            // Mute ONLY this playback attempt temporarily without changing global isMuted!
            vid.muted = true;
            vid.play().catch(() => {});
            cleanupTouchRetry();
            retryOnTouch = () => {
              if (!isMuted) {
                vid.muted = false;
                vid.play().then(() => {
                  vid.dataset.audioUnlocked = "1";
                }).catch(() => {});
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
  ]);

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
    };
  }, []);

  const handleStageTap = () => {
    if (Date.now() < suppressNextClickUntilRef.current) {
      return;
    }
    const now = Date.now();
    if (now - lastTapAtRef.current < 270) {
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapAtRef.current = 0;
      onDoubleTapLike(ad);
      setHeartBurst(true);
      if (heartBurstTimerRef.current) {
        window.clearTimeout(heartBurstTimerRef.current);
      }
      heartBurstTimerRef.current = window.setTimeout(() => {
        setHeartBurst(false);
        heartBurstTimerRef.current = null;
      }, 620);
      return;
    }

    lastTapAtRef.current = now;
    if (singleTapTimerRef.current) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      onTogglePlayPause();
      singleTapTimerRef.current = null;
    }, 230);
  };

  const seekVideoFromClientX = useCallback((clientX: number) => {
    const track = scrubTrackRef.current;
    const vid = videoRef.current;
    if (!track || !vid || !Number.isFinite(vid.duration) || vid.duration <= 0) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    try {
      vid.currentTime = ratio * vid.duration;
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio})`;
      }
    } catch {
      // ignore seek before ready
    }
  }, []);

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
      data-reel-index={index}
      data-reel-active={isActive ? "true" : undefined}
      aria-label={ad.headline || ad.brand_name}
      className="relative h-[100dvh] w-full shrink-0 snap-start snap-always overflow-hidden bg-black"
    >
      {/* Interactive Media Canvas */}
      <div
        onClick={handleStageTap}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (!isActive || !isVideo || isPaused || isPausedByOverlay) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (e.clientX < rect.left + rect.width * 0.65) return;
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
            suppressNextClickUntilRef.current = Date.now() + 10_000;
            setIsFastForwarding(true);
          }, 220);
        }}
        onPointerMove={(e) => {
          if (!pointerStartRef.current || hold2xTimerRef.current === null) return;
          const dx = Math.abs(e.clientX - pointerStartRef.current.x);
          const dy = Math.abs(e.clientY - pointerStartRef.current.y);
          if (dx > 14 || dy > 14) {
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
        className="relative flex h-full w-full cursor-pointer touch-pan-y select-none items-center justify-center bg-black"
      >
        {/* Blurred ambient backdrop for square / landscape ads (active slide only for 60fps scroll) */}
        {isActive && !isTallMedia && posterUrl && posterLoaded && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={posterUrl}
              alt=""
              aria-hidden="true"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
              className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
            />
            <div className="pointer-events-none absolute inset-0 bg-black/35" />
          </>
        )}

        {/* Backing Poster Image (auto-retries via proxy & fallback; never shows raw broken [?] icon) */}
        {posterUrl && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            key={posterUrl}
            src={posterUrl}
            alt=""
            decoding="async"
            onLoad={(e) => {
              const img = e.currentTarget;
              setPosterLoaded(true);
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setIsTallMedia(img.naturalWidth / img.naturalHeight <= 0.78);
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
              posterLoaded ? "opacity-100" : "opacity-0"
            } transition-opacity duration-150 ${
              isTallMedia
                ? "h-full w-full object-cover"
                : "max-h-[82dvh] w-full object-contain"
            }`}
          />
        )}

        {/* Foreground Video (pre-buffered ahead of swipe, auto-retries once on transient error) */}
        {isVideo && shouldMountVideo ? (
          <video
            ref={videoRef}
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
                setIsTallMedia(v.videoWidth / v.videoHeight <= 0.78);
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
            onWaiting={() => {
              if (isActive) setIsBuffering(true);
            }}
            onStalled={() => {
              if (isActive) setIsBuffering(true);
            }}
            onTimeUpdate={(e) => {
              if (!isActive) return;
              const v = e.currentTarget;
              if (v.duration > 0) {
                const ratio = Math.min(1, Math.max(0, v.currentTime / v.duration));
                if (progressBarRef.current) {
                  progressBarRef.current.style.transform = `scaleX(${ratio})`;
                }
                onProgress(ratio);
              }
            }}
            onError={() => {
              if (videoRetry < 1) {
                setVideoRetry((r) => r + 1);
              } else {
                setVideoFailed(true);
                setIsBuffering(false);
                notifyMediaReady();
              }
            }}
            className={`relative z-[2] transition-opacity duration-150 ${
              videoReady || !posterLoaded ? "opacity-100" : "opacity-0"
            } ${
              isTallMedia
                ? "h-full w-full object-cover"
                : "max-h-[82dvh] w-full object-contain"
            }`}
          />
        ) : !posterUrl ? (
          <div className="relative z-[1] flex max-w-[280px] flex-col items-center gap-3 px-6 text-center text-white/75">
            <span className="text-[13px] font-medium text-white/85">
              {ad.headline || ad.brand_name}
            </span>
            <button
              type="button"
              data-no-glass="true"
              onClick={(e) => {
                e.stopPropagation();
                setPosterCandidateIdx(0);
                setPosterLoaded(false);
                setVideoFailed(false);
                setVideoRetry(0);
              }}
              className="rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-[12px] font-semibold text-white active:scale-95"
            >
              Indlæs igen
            </button>
          </div>
        ) : null}

        {/* Paused Indicator Pill (top-left under close button, matching reference) */}
        {isActive && isPaused && (
          <div
            className="pointer-events-none absolute left-4 z-20 flex flex-col items-center gap-1"
            style={{ top: "calc(max(0.75rem, env(safe-area-inset-top)) + 3.5rem)" }}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md">
              <Pause className="h-4 w-4 fill-white text-white" />
            </div>
            <span className="text-[11px] font-medium text-white/90 drop-shadow">
              Pause
            </span>
          </div>
        )}

        {/* 2x Speed Pill Indicator (Instagram Reels hold right side) */}
        {isActive && isFastForwarding && !isPaused && !isPausedByOverlay && (
          <div
            className="pointer-events-none absolute inset-x-0 z-30 flex justify-center"
            style={{ top: "calc(max(0.75rem, env(safe-area-inset-top)) + 3.5rem)" }}
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/60 px-3 py-1 text-[12px] font-bold text-white shadow-lg backdrop-blur-md">
              <FastForward className="h-3.5 w-3.5 fill-white text-white" />
              <span>2x</span>
            </span>
          </div>
        )}

        {/* Double-Tap Heart Burst */}
        {heartBurst && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
            <Heart className="h-20 w-20 animate-ping fill-[#FF3040] text-[#FF3040] opacity-90" />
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

      {/* Right Vertical Action Stack — Instagram Reels style (Like, Save, DM, Details, Brand Avatar) */}
      <div className="absolute right-3 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+72px)] z-20 flex flex-col items-center gap-3.5 lg:bottom-8 lg:right-3.5 lg:gap-5">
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

      {/* Bottom-Left Metadata Overlay — Compact Instagram Reels Layout + "Why this ad worked" on Top */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/82 via-black/32 to-transparent pb-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+70px)] pt-20 lg:pb-6">
        <div className="pl-4 pr-[4.5rem]">
          {/* Why this ad worked — Compact Glass Pill on Top Above Brand Name */}
          <button
            type="button"
            data-no-glass="true"
            onClick={(e) => {
              e.stopPropagation();
              onOpenAiSheet(ad);
            }}
            className="pointer-events-auto mb-2 inline-flex max-w-full items-center gap-2 rounded-full border border-white/15 bg-white/[0.15] px-3 py-1.5 text-left backdrop-blur-xl transition-transform active:scale-[0.98]"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#93ADFF]" />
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

          <div className="mt-1.5 flex items-center gap-1.5 overflow-hidden">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-md">
              <Eye className="h-3 w-3 shrink-0 text-white" />
              <span>
                {formattedImpressions} · {activeDays}d
              </span>
            </span>

            <span className="inline-flex max-w-[155px] items-center truncate rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-md">
              {categoryTag}
            </span>

            {seasonalSale && (
              <span className="inline-flex shrink-0 items-center rounded-full border border-[#FDE68A]/45 bg-[#FEF3C7]/20 px-2 py-0.5 text-[11px] font-semibold text-[#FDE68A] backdrop-blur-md">
                {seasonalSale}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Raised Playtime / Scrub Progress Bar (100% visible above the Instagram floating nav bar) */}
      {isVideo && (
        <div
          ref={scrubTrackRef}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            isScrubbingRef.current = true;
            seekVideoFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!isScrubbingRef.current) return;
            seekVideoFromClientX(e.clientX);
          }}
          onPointerUp={() => {
            isScrubbingRef.current = false;
          }}
          onPointerCancel={() => {
            isScrubbingRef.current = false;
          }}
          className="absolute inset-x-3 bottom-[calc(max(1.375rem,env(safe-area-inset-bottom,0px)+10px)+56px)] z-20 cursor-pointer py-2 lg:inset-x-0 lg:bottom-2"
        >
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/25 lg:rounded-none">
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
  const [renderedCount, setRenderedCount] = useState(INITIAL_WINDOW);
  const [activeReadyIdx, setActiveReadyIdx] = useState<number>(-1);
  const [nextReadyIdx, setNextReadyIdx] = useState<number>(-1);
  const [isConstrained] = useState<boolean>(() => isConstrainedNetwork());
  const [isMuted, setIsMuted] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [folderSheetAdId, setFolderSheetAdId] = useState<string | null>(null);
  const [aiSheetAdId, setAiSheetAdId] = useState<string | null>(null);
  const [dmShareAdId, setDmShareAdId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");

  const sessionSeenIdsRef = useRef<Set<string>>(new Set());
  const swipesSinceRerankRef = useRef(0);
  const rerankTimerRef = useRef<number | null>(null);
  const dwellStartRef = useRef<number>(0);
  const activeVideoProgressRef = useRef(0);
  const engagedCurrentRef = useRef(false);
  const prevIndexRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const brandById = useMemo(
    () => new Map(brands.map((b) => [b.id, b])),
    [brands]
  );

  const adsById = useMemo(() => new Map(ads.map((a) => [a.id, a])), [ads]);

  const [{ initialProfile, initialIds, initialSeed }] = useState(() => {
    const seed = Math.floor(Math.random() * 1_000_000) + 1;
    const profile = loadTasteProfile(ads, brands);
    const ids = buildReelsFeed({
      tab: "for-you",
      ads,
      brands,
      rankIndex,
      profile,
      sessionSeed: seed,
    }).map((a) => a.id);
    return { initialProfile: profile, initialIds: ids, initialSeed: seed };
  });

  const sessionSeedRef = useRef<number>(initialSeed);
  const [tasteProfile, setTasteProfile] = useState<ReelsTasteProfile>(initialProfile);
  const tasteProfileRef = useRef<ReelsTasteProfile>(initialProfile);

  // Ordered sequence of ad IDs for the active Reels tab (preserves scroll/feed stability when an ad's favorite/boards update)
  const [feedOrderIds, setFeedOrderIds] = useState<string[]>(initialIds);

  // Sync any newly added or updated ads cleanly into feedOrderIds
  const feedAds = useMemo(() => {
    const resolved: Ad[] = [];
    const seen = new Set<string>();
    for (const id of feedOrderIds) {
      const fresh = adsById.get(id);
      if (fresh && !seen.has(id)) {
        seen.add(id);
        resolved.push(fresh);
      }
    }
    for (const ad of ads) {
      if (!seen.has(ad.id) && isAdAllowedInReelsTab(ad, activeTab)) {
        seen.add(ad.id);
        resolved.push(ad);
      }
    }
    return resolved;
  }, [feedOrderIds, adsById, ads, activeTab]);

  const feedAdsRef = useRef<Ad[]>(feedAds);

  useEffect(() => {
    tasteProfileRef.current = tasteProfile;
  }, [tasteProfile]);

  useEffect(() => {
    feedAdsRef.current = feedAds;
  }, [feedAds]);

  useEffect(() => {
    sessionSeedRef.current = Math.floor(Math.random() * 1_000_000) + 1;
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
    };
  }, [releaseAllVideos]);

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
      setTasteProfile(nextProfile);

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
        });
        setFeedOrderIds(reranked.map((a) => a.id));
      }
    },
    [activeTab, brandById, brands, rankIndex]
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
          });
          setFeedOrderIds(reranked.map((a) => a.id));
        });
      }, 450);
    },
    [activeTab, brands, rankIndex]
  );

  useEffect(() => {
    return () => {
      if (rerankTimerRef.current !== null) {
        window.clearTimeout(rerankTimerRef.current);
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

      if (signal) {
        const nextProfile = recordReelsInteraction(
          tasteProfileRef.current,
          leavingAd,
          brandById.get(leavingAd.brand_id),
          signal,
          sessionSeenIdsRef.current
        );
        tasteProfileRef.current = nextProfile;
        if (!isClosing) {
          setTasteProfile(nextProfile);
        }
      }

      if (isClosing) {
        if (rerankTimerRef.current !== null) {
          window.clearTimeout(rerankTimerRef.current);
          rerankTimerRef.current = null;
        }
        return;
      }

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
      });

      setActiveTab(tab);
      setFeedOrderIds(rebuilt.map((a) => a.id));
      setActiveIndex(0);
      setActiveReadyIdx(-1);
      setNextReadyIdx(-1);
      setRenderedCount(INITIAL_WINDOW);
      setIsPaused(false);
      prevIndexRef.current = 0;
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;

      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: "auto" });
      }
    },
    [activeTab, ads, brands, rankIndex, flushDwellForIndex]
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
      flushDwellForIndex(prevIndexRef.current);
      prevIndexRef.current = clamped;
      dwellStartRef.current = Date.now();
      activeVideoProgressRef.current = 0;
      engagedCurrentRef.current = false;
      setIsPaused(false);
      setActiveIndex(clamped);
      setRenderedCount((prev) =>
        clamped >= prev - 10
          ? Math.min(feedAdsRef.current.length, prev + WINDOW_STEP)
          : prev
      );
    },
    [flushDwellForIndex]
  );

  // Rock-solid passive scroll + scrollend active-index sync (never misses fast iOS flicks)
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;

    let rafId: number | null = null;
    let settleTimer: number | null = null;

    const syncIndexFromScroll = () => {
      const slideHeight = root.clientHeight;
      if (slideHeight <= 0) return;
      const nextIdx = Math.round(root.scrollTop / slideHeight);
      commitSlideTransition(nextIdx);
    };

    const handleScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          syncIndexFromScroll();
        });
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(syncIndexFromScroll, 140);
    };

    const handleTouchUnlock = () => {
      if (!isMutedRef.current) {
        primeVideosInGesture(true);
      }
    };

    root.addEventListener("scroll", handleScroll, { passive: true });
    root.addEventListener("scrollend", syncIndexFromScroll, { passive: true });
    root.addEventListener("touchstart", handleTouchUnlock, { passive: true });
    root.addEventListener("touchend", handleTouchUnlock, { passive: true });
    return () => {
      root.removeEventListener("scroll", handleScroll);
      root.removeEventListener("scrollend", syncIndexFromScroll);
      root.removeEventListener("touchstart", handleTouchUnlock);
      root.removeEventListener("touchend", handleTouchUnlock);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [commitSlideTransition, activeTab, feedAds.length, primeVideosInGesture]);

  // Safety timeout: unlock +1 preloading even if a slow/stalled active video takes >900ms
  useEffect(() => {
    const targetIdx = activeIndex;
    const timer = window.setTimeout(() => {
      setActiveReadyIdx((prev) => (prev === targetIdx ? prev : targetIdx));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [activeIndex]);

  // Priority-gated background preloading: runs ONLY after active slide has its first frame
  useEffect(() => {
    if (activeReadyIdx !== activeIndex) return;
    preloadReelsWindow(feedAds, activeIndex, 6, 2);
  }, [feedAds, activeIndex, activeReadyIdx]);

  const handleTogglePlayPause = useCallback(() => {
    setIsPaused((p) => !p);
  }, []);

  const handleSlideProgress = useCallback((ratio: number) => {
    if (ratio > activeVideoProgressRef.current) {
      activeVideoProgressRef.current = ratio;
    }
  }, []);

  const handleSlideReady = useCallback((idx: number) => {
    const cur = prevIndexRef.current;
    if (idx === cur) {
      setActiveReadyIdx((prev) => (prev === idx ? prev : idx));
    } else if (idx === cur + 1) {
      setNextReadyIdx((prev) => (prev === idx ? prev : idx));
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

  const visibleSlides = useMemo(
    () => feedAds.slice(0, renderedCount),
    [feedAds, renderedCount]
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
        {/* TOP OVERLAY BAR: Close (left) · For you / Trending / New (center) · Mute (right) */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-[#18181B]/80 via-[#18181B]/30 to-transparent px-4 pb-6"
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

            {/* Mute / Unmute Button (unlocks & persists iOS audio across swipes) */}
            <button
              type="button"
              data-no-glass="true"
              onClick={() => {
                const nextMuted = !isMuted;
                setIsMuted(nextMuted);
                isMutedRef.current = nextMuted;
                if (!nextMuted) {
                  primeVideosInGesture(true);
                } else {
                  const videos =
                    scrollContainerRef.current?.querySelectorAll<HTMLVideoElement>("video") || [];
                  for (const vid of videos) {
                    vid.muted = true;
                  }
                }
              }}
              aria-label={isMuted ? "Slå lyd til" : "Slå lyd fra"}
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#222226]/75 text-white backdrop-blur-xl transition-transform active:scale-90"
            >
              {isMuted ? (
                <VolumeX className="h-4.5 w-4.5 text-white" />
              ) : (
                <Volume2 className="h-4.5 w-4.5 text-white" />
              )}
            </button>
          </div>
        </div>

        {/* VERTICAL SNAP SCROLL CONTAINER */}
        {visibleSlides.length > 0 ? (
          <div
            ref={scrollContainerRef}
            className="no-scrollbar h-[100dvh] w-full snap-y snap-mandatory overflow-y-scroll overscroll-y-contain"
          >
            {visibleSlides.map((ad, idx) => {
              const delta = idx - activeIndex;
              // True windowed virtualization: mount only [-2..+3] slides so scroll & GPU memory stay constant
              if (delta < -2 || delta > 3) {
                return (
                  <div
                    key={ad.id}
                    data-reel-index={idx}
                    className="h-[100dvh] w-full shrink-0 snap-start snap-always bg-black"
                  />
                );
              }
              const isActiveReady = activeReadyIdx === activeIndex;
              const isNextReady = nextReadyIdx === activeIndex + 1;
              const shouldMountVideo = delta >= -1 && delta <= 2;
              const preloadMode: "auto" | "metadata" | "none" =
                delta === 0
                  ? "auto"
                  : delta === 1
                    ? isActiveReady
                      ? "auto"
                      : "metadata"
                    : delta === 2
                      ? isActiveReady && isNextReady && !isConstrained
                        ? "auto"
                        : "metadata"
                      : delta === -1
                        ? "metadata"
                        : "none";
              return (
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
                  isPausedByModal ||
                  Boolean(folderSheetAd) ||
                  Boolean(aiSheetAd) ||
                  Boolean(dmShareAd)
                }
                onTogglePlayPause={handleTogglePlayPause}
                onDoubleTapLike={handleDoubleTapLike}
                onToggleFavorite={handleToggleFavoriteAction}
                onOpenSaveSheet={handleOpenSaveSheet}
                onOpenAiSheet={handleOpenAiSheet}
                onOpenDmSheet={handleOpenDmSheet}
                onOpenAd={handleOpenAdAction}
                onOpenBrand={onOpenBrand}
                onProgress={handleSlideProgress}
                onMediaReady={handleSlideReady}
              />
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
                      <Sparkles className="h-4 w-4" />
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
