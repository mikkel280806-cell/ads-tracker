import React, { useState } from "react";
import {
  type AppActionsContext,
  type McpAdSummary,
  type McpFolder,
} from "../types";
import { IconPlay } from "../icons";

function getDomainFavicon(websiteUrl?: string | null): string | null {
  if (!websiteUrl) return null;
  try {
    const u = new URL(websiteUrl.startsWith("http") ? websiteUrl : `https://${websiteUrl}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || !host.includes(".")) return null;
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
  } catch {
    return null;
  }
}

export function BrandAvatar({
  name,
  logoUrl,
  websiteUrl,
  initials,
  color,
  round = false,
}: {
  name: string;
  logoUrl?: string | null;
  websiteUrl?: string | null;
  initials?: string;
  color?: string;
  round?: boolean;
}) {
  const [stage, setStage] = useState<"primary" | "favicon" | "initials">("primary");
  const shapeClass = round ? " flk-avatar-round" : "";
  const faviconUrl = getDomainFavicon(websiteUrl);
  const activeSrc =
    stage === "primary"
      ? logoUrl || faviconUrl
      : stage === "favicon"
        ? faviconUrl
        : null;

  if (activeSrc && stage !== "initials") {
    return (
      <img
        src={activeSrc}
        alt={name}
        className={`flk-avatar${shapeClass}`}
        onError={() => {
          if (stage === "primary" && faviconUrl && logoUrl !== faviconUrl) {
            setStage("favicon");
          } else {
            setStage("initials");
          }
        }}
      />
    );
  }
  return (
    <span
      className={`flk-avatar-fallback${shapeClass}`}
      style={{ backgroundColor: color || "#18181b" }}
    >
      {(initials || name.slice(0, 2)).toUpperCase()}
    </span>
  );
}

export function AdCardItem({
  ad,
  rank,
  ctx,
}: {
  ad: McpAdSummary;
  rank?: number;
  folders?: McpFolder[];
  ctx: AppActionsContext;
}) {
  const [playing, setPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const displayRank = rank ?? ad.brand_rank ?? null;
  const medalRank =
    displayRank === 1 || displayRank === 2 || displayRank === 3
      ? displayRank
      : null;

  const isPlayableVideo =
    ad.media_type === "video" && Boolean(ad.media_url) && !videoFailed;
  const thumbSrc = !imgFailed ? ad.thumbnail_url || "" : "";
  const fallbackImgSrc =
    !imgFailed && !isPlayableVideo && ad.media_type !== "video"
      ? ad.media_url || ""
      : "";

  const openDetail = () => {
    void ctx.callTool("get_ad_details", { ad_id: ad.id });
  };

  const handleMediaClick = () => {
    if (isPlayableVideo && !playing) {
      setPlaying(true);
      return;
    }
    if (!isPlayableVideo) {
      openDetail();
    }
  };

  return (
    <article className="flk-ad-card">
      {/* Simplified Flake Card Header: Round Avatar + #1/#2/#3 Medal + Brand + Green-Dot Days Pill */}
      <div className="flk-ad-header">
        <button
          type="button"
          className="flk-ad-brand-btn"
          onClick={openDetail}
          title={`Se detaljer for ${ad.brand_name}`}
        >
          <div className="flk-ad-avatar-wrap">
            <BrandAvatar
              round
              name={ad.brand_name}
              logoUrl={ad.brand_logo_url}
              initials={ad.brand_avatar_initials}
              color={ad.brand_avatar_color}
            />
            {medalRank && (
              <span className={`flk-medal flk-medal-${medalRank}`}>
                {medalRank}
              </span>
            )}
          </div>
          <span className="flk-ad-brand">{ad.brand_name}</span>
        </button>

        {ad.active_days > 0 && (
          <span className="flk-days-pill">
            <span className="flk-days-dot" />
            {ad.active_days} D
          </span>
        )}
      </div>

      {/* 4:5 Creative Media Viewport (zero CSS grid aspect-ratio overlap on iOS) */}
      <div className="flk-ad-media-wrap">
        <div className="flk-ad-frame">
          {playing && isPlayableVideo ? (
            <video
              src={ad.media_url}
              poster={thumbSrc || undefined}
              controls
              autoPlay
              playsInline
              className="flk-ad-video-playing"
              onError={() => {
                setVideoFailed(true);
                setPlaying(false);
              }}
            />
          ) : thumbSrc ? (
            <img
              src={thumbSrc}
              alt={ad.headline || ad.brand_name}
              loading="lazy"
              className="flk-ad-img flk-ad-clickable"
              onClick={handleMediaClick}
              onError={() => setImgFailed(true)}
            />
          ) : isPlayableVideo ? (
            <div
              className="flk-ad-poster-wrap flk-ad-clickable"
              onClick={handleMediaClick}
            >
              <video
                src={ad.media_url}
                preload="metadata"
                playsInline
                muted
                className="flk-ad-video-poster"
                onError={() => setVideoFailed(true)}
              />
            </div>
          ) : fallbackImgSrc ? (
            <img
              src={fallbackImgSrc}
              alt={ad.headline || ad.brand_name}
              loading="lazy"
              className="flk-ad-img flk-ad-clickable"
              onClick={openDetail}
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div className="flk-ad-empty" onClick={openDetail}>
              Ingen preview
            </div>
          )}

          {/* Centered translucent frosted Play button for videos before playing */}
          {isPlayableVideo && !playing && (
            <button
              type="button"
              className="flk-play-btn"
              aria-label={`Afspil video fra ${ad.brand_name}`}
              onClick={(e) => {
                e.stopPropagation();
                setPlaying(true);
              }}
            >
              <IconPlay size={15} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export function AdsView({
  mode,
  totalMatched,
  offset,
  limit,
  resolvedBrand,
  filters,
  ads,
  folder,
  ctx,
}: {
  mode: "ads" | "leaderboard" | "folder_ads";
  totalMatched: number;
  offset: number;
  limit: number;
  resolvedBrand?: { id: string; name: string } | null;
  filters: {
    query?: string;
    brand?: string;
    market?: string;
    media_type?: string;
    scaled_only?: boolean;
    dedicated_lp_only?: boolean;
    sort_by?: string;
    folder_id?: string;
  };
  ads: McpAdSummary[];
  folders: McpFolder[];
  folder?: McpFolder;
  ctx: AppActionsContext;
}) {
  const effectiveLimit = Math.min(15, Math.max(1, limit || 8));
  const hasMore =
    mode === "leaderboard"
      ? ads.length < totalMatched && ads.length < 15
      : mode !== "folder_ads" && offset + ads.length < totalMatched;
  const hasPrev = mode === "ads" && offset > 0;

  const loadMore = () => {
    if (mode === "leaderboard") {
      void ctx.callTool(
        "get_winning_ads_leaderboard",
        {
          brand: resolvedBrand?.id || filters.brand || undefined,
          market: filters.market || "ALL",
          media_type: filters.media_type || "all",
          limit: Math.min(15, Math.max(ads.length, effectiveLimit) + 7),
        },
        { pushHistory: false }
      );
      return;
    }

    const canExpandInPlace = offset === 0 && ads.length < 15;
    void ctx.callTool(
      "search_ads",
      {
        query: filters.query || undefined,
        brand: resolvedBrand?.id || filters.brand || undefined,
        market: filters.market || undefined,
        media_type: filters.media_type || undefined,
        scaled_only: filters.scaled_only || undefined,
        dedicated_lp_only: filters.dedicated_lp_only || undefined,
        sort_by: filters.sort_by || "top",
        folder_id: filters.folder_id || undefined,
        limit: canExpandInPlace ? Math.min(15, ads.length + 7) : effectiveLimit,
        offset: canExpandInPlace ? 0 : offset + ads.length,
      },
      { pushHistory: false }
    );
  };

  const loadPrev = () => {
    void ctx.callTool(
      "search_ads",
      {
        query: filters.query || undefined,
        brand: resolvedBrand?.id || filters.brand || undefined,
        market: filters.market || undefined,
        media_type: filters.media_type || undefined,
        scaled_only: filters.scaled_only || undefined,
        dedicated_lp_only: filters.dedicated_lp_only || undefined,
        sort_by: filters.sort_by || "top",
        folder_id: filters.folder_id || undefined,
        limit: effectiveLimit,
        offset: Math.max(0, offset - effectiveLimit),
      },
      { pushHistory: false }
    );
  };

  return (
    <div className="flk-stack">
      {folder && (
        <div className="flk-context-head">
          <span className="flk-context-title">{folder.name}</span>
        </div>
      )}

      {ads.length === 0 ? (
        <div className="flk-caption" style={{ padding: "8px 2px" }}>
          Ingen annoncer fundet.
        </div>
      ) : (
        <div className="flk-ads-grid">
          {ads.map((ad, idx) => (
            <AdCardItem
              key={ad.id}
              ad={ad}
              rank={offset + idx + 1}
              ctx={ctx}
            />
          ))}
        </div>
      )}

      {(hasPrev || hasMore) && (
        <div className="flk-more-wrap">
          {hasPrev && (
            <button type="button" className="flk-more-btn" onClick={loadPrev}>
              ← Forrige
            </button>
          )}
          {hasMore && (
            <button type="button" className="flk-more-btn" onClick={loadMore}>
              Vis flere
            </button>
          )}
        </div>
      )}
    </div>
  );
}
