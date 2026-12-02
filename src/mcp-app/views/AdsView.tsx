import React, { useState } from "react";
import {
  medalStyle,
  type AppActionsContext,
  type McpAdSummary,
  type McpFolder,
} from "../types";
import { IconExternal } from "../icons";

export function BrandAvatar({
  name,
  logoUrl,
  initials,
  color,
}: {
  name: string;
  logoUrl?: string | null;
  initials?: string;
  color?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={name}
        className="flk-avatar"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className="flk-avatar-fallback"
      style={{ backgroundColor: color || "#0027eb" }}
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
  const [videoFailed, setVideoFailed] = useState(false);
  const displayRank = rank ?? ad.brand_rank ?? null;
  const medal = medalStyle(displayRank);

  const metaParts: string[] = [];
  if (ad.active_days > 0) metaParts.push(`${ad.active_days}d`);
  if (ad.duplicated_count > 1) metaParts.push(`${ad.duplicated_count}x`);

  const externalUrl = ad.external_ad_id
    ? `https://www.facebook.com/ads/library/?id=${encodeURIComponent(ad.external_ad_id)}`
    : ad.source_url || ad.landing_page_url || "";

  const displayTitle = ad.hook_0_3s
    ? `“${ad.hook_0_3s}”`
    : ad.headline || ad.primary_text_preview || "Meta Ad";

  const openDetail = () => {
    void ctx.callTool("get_ad_details", { ad_id: ad.id });
  };

  return (
    <article className="flk-ad-card">
      <div className="flk-ad-media">
        {ad.media_type === "video" && ad.media_url && !videoFailed ? (
          <video
            src={ad.media_url}
            poster={ad.thumbnail_url || undefined}
            controls
            playsInline
            preload="metadata"
            onError={() => setVideoFailed(true)}
          />
        ) : ad.thumbnail_url || (!videoFailed && ad.media_url) ? (
          <img
            src={ad.thumbnail_url || ad.media_url}
            alt={ad.headline || ad.brand_name}
            loading="lazy"
            className="flk-ad-media-clickable"
            onClick={openDetail}
          />
        ) : (
          <div
            className="flk-ad-media-clickable"
            onClick={openDetail}
            style={{
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "rgba(255,255,255,0.45)",
              fontSize: 11.5,
            }}
          >
            Ingen preview
          </div>
        )}

        {displayRank != null && displayRank > 0 && (
          <span
            className={`flk-media-pill flk-media-pill-left${
              medal ? ` flk-media-pill-${medal}` : ""
            }`}
          >
            #{displayRank}
          </span>
        )}

        {metaParts.length > 0 && (
          <span className="flk-media-pill flk-media-pill-right">
            {metaParts.join(" · ")}
          </span>
        )}

        {ad.carousel_cards_count && ad.carousel_cards_count > 1 ? (
          <span className="flk-media-pill flk-media-pill-bottom">
            1/{ad.carousel_cards_count}
          </span>
        ) : null}
      </div>

      <div
        className="flk-ad-footer"
        role="button"
        tabIndex={0}
        onClick={openDetail}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDetail();
          }
        }}
      >
        <div className="flk-ad-brand-row">
          <span className="flk-ad-brand">{ad.brand_name}</span>
          {externalUrl && (
            <button
              type="button"
              className="flk-icon-btn"
              title="Åbn i Meta Ad Library"
              aria-label="Åbn eksternt link"
              onClick={(e) => {
                e.stopPropagation();
                ctx.openLink(externalUrl);
              }}
            >
              <IconExternal size={11} />
            </button>
          )}
        </div>

        <div className="flk-ad-title">{displayTitle}</div>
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
  const showCaption = Boolean(folder) || totalMatched > limit;
  const hasMore = mode !== "folder_ads" && offset + ads.length < totalMatched;

  const captionText = folder
    ? `${folder.name} · ${ads.length} annoncer`
    : `${resolvedBrand?.name ? `${resolvedBrand.name} · ` : ""}${ads.length} af ${totalMatched.toLocaleString("da-DK")} annoncer`;

  const loadMore = () => {
    if (mode === "leaderboard") {
      void ctx.callTool(
        "get_winning_ads_leaderboard",
        {
          brand: resolvedBrand?.id || filters.brand || undefined,
          market: filters.market || "ALL",
          media_type: filters.media_type || "all",
          limit: Math.min(50, Math.max(ads.length, limit || 10) + 10),
        },
        { pushHistory: false }
      );
      return;
    }

    const canExpandInPlace = offset === 0 && ads.length < 50;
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
        limit: canExpandInPlace ? Math.min(50, ads.length + 10) : limit || 12,
        offset: canExpandInPlace ? 0 : offset + ads.length,
      },
      { pushHistory: false }
    );
  };

  return (
    <div className="flk-stack">
      {showCaption && <div className="flk-caption">{captionText}</div>}

      {ads.length === 0 ? (
        <div className="flk-caption" style={{ padding: "12px 2px" }}>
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

      {hasMore && (
        <div className="flk-more-wrap">
          <button
            type="button"
            className="flk-pill flk-pill-btn"
            style={{ padding: "5px 14px" }}
            onClick={loadMore}
          >
            Vis flere
          </button>
        </div>
      )}
    </div>
  );
}
