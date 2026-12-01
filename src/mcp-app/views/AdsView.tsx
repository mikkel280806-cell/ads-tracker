import React, { useState } from "react";
import {
  cleanHost,
  fmtCompact,
  fmtFullDkk,
  medalStyle,
  type AppActionsContext,
  type McpAdSummary,
  type McpFolder,
} from "../types";
import {
  IconBookmark,
  IconCheck,
  IconMic,
  IconSearch,
  IconTrash,
} from "../icons";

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
  folders,
  ctx,
  folderContextId,
  onAfterFolderRemove,
}: {
  ad: McpAdSummary;
  folders: McpFolder[];
  ctx: AppActionsContext;
  folderContextId?: string;
  onAfterFolderRemove?: (adId: string) => void;
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [localBoards, setLocalBoards] = useState<string[]>(ad.board_ids || []);
  const medal = medalStyle(ad.brand_rank);
  const isSaved = localBoards.length > 0;

  const toggleFolder = async (folder: McpFolder) => {
    const alreadyIn = localBoards.includes(folder.id);
    const action = alreadyIn ? "remove" : "add";
    const next = alreadyIn
      ? localBoards.filter((id) => id !== folder.id)
      : [...localBoards, folder.id];
    setLocalBoards(next);

    // Call without pushing history or navigating so user stays in the feed cleanly
    const res = await ctx.callTool(
      "save_ad_to_folder",
      { action, ad_id: ad.id, folder_id: folder.id },
      { pushHistory: false, stayOnView: true }
    );
    if (res) {
      ctx.toast(
        action === "add"
          ? `Gemt i "${folder.name}"`
          : `Fjernet fra "${folder.name}"`
      );
      if (action === "remove" && folderContextId === folder.id) {
        onAfterFolderRemove?.(ad.id);
      }
    }
  };

  return (
    <div className="flk-ad-card">
      {/* Brand header */}
      <div
        className="flk-between"
        style={{ padding: "8px 10px", borderBottom: "1px solid var(--flk-border)" }}
      >
        <button
          type="button"
          onClick={() =>
            void ctx.callTool("get_shop_intelligence", { brand: ad.brand_id || ad.brand_name })
          }
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            border: "none",
            background: "transparent",
            padding: 0,
            minWidth: 0,
            textAlign: "left",
          }}
        >
          <BrandAvatar
            name={ad.brand_name}
            logoUrl={ad.brand_logo_url}
            initials={ad.brand_avatar_initials}
            color={ad.brand_avatar_color}
          />
          <div style={{ minWidth: 0 }}>
            <div className="flk-truncate" style={{ fontWeight: 700, fontSize: 12 }}>
              {ad.brand_name}
            </div>
            <div className="flk-muted" style={{ fontSize: 10.5 }}>
              {ad.market} · {ad.media_type.toUpperCase()}
            </div>
          </div>
        </button>

        <div className="flk-row" style={{ gap: 4, flexShrink: 0 }}>
          {medal && (
            <span className={`flk-medal flk-medal-${medal}`} title={`Brand rank #${ad.brand_rank}`}>
              #{ad.brand_rank}
            </span>
          )}
          <span className="flk-pill" style={{ fontSize: 10.5 }}>
            <span className="flk-live-dot" />
            {ad.active_days}d
          </span>
        </div>
      </div>

      {/* Media container */}
      <div className="flk-ad-media">
        {ad.media_type === "video" && ad.media_url ? (
          <video
            src={ad.media_url}
            poster={ad.thumbnail_url || undefined}
            controls
            playsInline
            preload="metadata"
          />
        ) : ad.thumbnail_url || ad.media_url ? (
          <img
            src={ad.thumbnail_url || ad.media_url}
            alt={ad.headline || ad.brand_name}
            loading="lazy"
          />
        ) : (
          <div
            style={{
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#94a3b8",
              fontSize: 12,
            }}
          >
            Ingen medie-preview
          </div>
        )}

        {ad.duplicated_count > 1 && (
          <span
            style={{
              position: "absolute",
              top: 8,
              left: 8,
              background: "rgba(15, 23, 42, 0.82)",
              color: "#FFFFFF",
              padding: "2px 7px",
              borderRadius: 999,
              fontSize: 10.5,
              fontWeight: 700,
            }}
          >
            ×{ad.duplicated_count} varianter
          </span>
        )}
        {ad.carousel_cards_count && ad.carousel_cards_count > 1 ? (
          <span
            style={{
              position: "absolute",
              top: 8,
              right: 8,
              background: "rgba(15, 23, 42, 0.82)",
              color: "#FFFFFF",
              padding: "2px 7px",
              borderRadius: 999,
              fontSize: 10.5,
              fontWeight: 700,
            }}
          >
            {ad.carousel_cards_count} slides
          </span>
        ) : null}
      </div>

      {/* Body */}
      <div style={{ padding: "9px 10px", display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
        {ad.hook_0_3s && (
          <div
            className="flk-pill flk-pill-cobalt flk-clamp-2"
            style={{ borderRadius: 8, padding: "4px 7px", fontSize: 11, lineHeight: 1.35 }}
          >
            Hook: “{ad.hook_0_3s}”
          </div>
        )}

        <div className="flk-clamp-2" style={{ fontWeight: 600, fontSize: 12 }}>
          {ad.headline || ad.primary_text_preview || "Meta Ad"}
        </div>

        <div className="flk-between flk-muted" style={{ fontSize: 11, marginTop: "auto" }}>
          <span>Reach: {fmtCompact(ad.eu_reach || ad.impressions)}</span>
          <span>{ad.est_spend_dkk ? fmtFullDkk(ad.est_spend_dkk) : ad.cta_text || cleanHost(ad.landing_page_url)}</span>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div
        className="flk-between"
        style={{
          padding: "7px 10px",
          borderTop: "1px solid var(--flk-border)",
          background: "var(--flk-bg-sub)",
          gap: 5,
        }}
      >
        <button
          type="button"
          className="flk-btn flk-btn-sm flk-btn-primary"
          style={{ flex: 1 }}
          onClick={() => void ctx.callTool("get_ad_details", { ad_id: ad.id })}
        >
          Inspect
        </button>

        {ad.media_type === "video" && !ad.has_transcript && (
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            title="Transskribér video"
            onClick={() => void ctx.callTool("transcribe_ad_video", { ad_id: ad.id })}
          >
            <IconMic size={12} />
          </button>
        )}

        {folderContextId ? (
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            title="Fjern fra mappe"
            onClick={() => {
              const target = folders.find((f) => f.id === folderContextId);
              if (target) void toggleFolder(target);
            }}
          >
            <IconTrash size={12} />
          </button>
        ) : (
          <button
            type="button"
            className={`flk-btn flk-btn-sm ${isSaved ? "flk-pill-cobalt" : ""}`}
            title="Gem i mappe"
            onClick={() => setPopoverOpen((p) => !p)}
          >
            <IconBookmark size={12} />
            {isSaved ? localBoards.length : "Gem"}
          </button>
        )}
      </div>

      {/* Folder Save Popover */}
      {popoverOpen && (
        <div className="flk-popover" onClick={(e) => e.stopPropagation()}>
          <div className="flk-between" style={{ padding: "2px 4px 6px", fontSize: 11, fontWeight: 700 }}>
            <span>Gem i mappe</span>
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              style={{ border: "none", background: "transparent", fontSize: 12 }}
            >
              ✕
            </button>
          </div>
          {folders.length === 0 ? (
            <div className="flk-muted" style={{ fontSize: 11, padding: 6 }}>
              Ingen mapper endnu. Opret én under Mapper.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {folders.map((f) => {
                const checked = localBoards.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    className="flk-btn flk-btn-sm"
                    style={{
                      justifyContent: "space-between",
                      borderColor: checked ? "var(--flk-cobalt)" : "transparent",
                    }}
                    onClick={() => void toggleFolder(f)}
                  >
                    <span className="flk-row" style={{ gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 999,
                          backgroundColor: f.accent_color || "#0027eb",
                          flexShrink: 0,
                        }}
                      />
                      <span className="flk-truncate">{f.name}</span>
                    </span>
                    {checked && <IconCheck size={12} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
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
  folders,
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
  const [query, setQuery] = useState(filters.query || "");
  const [market, setMarket] = useState(filters.market || "ALL");
  const [mediaType, setMediaType] = useState(filters.media_type || "all");
  const [sortBy, setSortBy] = useState(filters.sort_by || "top");
  const [scaledOnly, setScaledOnly] = useState(Boolean(filters.scaled_only));
  const [dedicatedLpOnly, setDedicatedLpOnly] = useState(Boolean(filters.dedicated_lp_only));
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);

  const visibleAds = ads.filter((a) => !hiddenIds.includes(a.id));

  const runFilter = (overrides?: Partial<{
    query: string;
    market: string;
    media_type: string;
    sort_by: string;
    scaled_only: boolean;
    dedicated_lp_only: boolean;
    offset: number;
  }>) => {
    const next = {
      query: overrides?.query ?? query,
      market: overrides?.market ?? market,
      media_type: overrides?.media_type ?? mediaType,
      sort_by: overrides?.sort_by ?? sortBy,
      scaled_only: overrides?.scaled_only ?? scaledOnly,
      dedicated_lp_only: overrides?.dedicated_lp_only ?? dedicatedLpOnly,
      offset: overrides?.offset ?? 0,
    };

    if (mode === "leaderboard") {
      void ctx.callTool("get_winning_ads_leaderboard", {
        market: next.market,
        media_type: next.media_type,
        limit: limit || 16,
      }, { pushHistory: false });
      return;
    }

    void ctx.callTool(
      "search_ads",
      {
        query: next.query.trim() || undefined,
        brand: resolvedBrand?.id || filters.brand || undefined,
        market: next.market,
        media_type: next.media_type,
        scaled_only: next.scaled_only || undefined,
        dedicated_lp_only: next.dedicated_lp_only || undefined,
        sort_by: next.sort_by,
        folder_id: filters.folder_id || undefined,
        limit: limit || 16,
        offset: next.offset,
      },
      { pushHistory: false }
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Header */}
      <div className="flk-between" style={{ flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>
            {mode === "folder_ads" && folder
              ? `Mappe: ${folder.name}`
              : mode === "leaderboard"
                ? "Top Winning Ads Leaderboard"
                : resolvedBrand
                  ? `${resolvedBrand.name} — Meta Ads`
                  : "Meta Ads Library"}
          </div>
          <div className="flk-muted" style={{ fontSize: 12 }}>
            {totalMatched.toLocaleString("da-DK")} unikke annoncer matcher
          </div>
        </div>

        {mode === "folder_ads" && folder && (
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            onClick={() => void ctx.callTool("list_folders", {})}
          >
            Alle mapper
          </button>
        )}
      </div>

      {/* Filter Bar (for ads & leaderboard) */}
      {mode !== "folder_ads" && (
        <div className="flk-card-sub flk-filter-bar">
          {mode === "ads" && (
            <form
              className="flk-search-wrap"
              onSubmit={(e) => {
                e.preventDefault();
                runFilter({ offset: 0 });
              }}
            >
              <IconSearch size={13} />
              <input
                className="flk-input"
                placeholder="Søg hook, copy, brand, LP..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </form>
          )}

          <select
            className="flk-select"
            value={market}
            onChange={(e) => {
              setMarket(e.target.value);
              runFilter({ market: e.target.value, offset: 0 });
            }}
          >
            <option value="ALL">Alle markeder</option>
            <option value="DK">Danmark (DK)</option>
            <option value="US">US / Global</option>
          </select>

          <select
            className="flk-select"
            value={mediaType}
            onChange={(e) => {
              setMediaType(e.target.value);
              runFilter({ media_type: e.target.value, offset: 0 });
            }}
          >
            <option value="all">Alle formater</option>
            <option value="video">Video</option>
            <option value="image">Image</option>
            <option value="carousel">Carousel</option>
          </select>

          {mode === "ads" && (
            <>
              <select
                className="flk-select"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  runFilter({ sort_by: e.target.value, offset: 0 });
                }}
              >
                <option value="top">Top Winners</option>
                <option value="reach">Højeste Reach</option>
                <option value="longest">Længst aktiv</option>
                <option value="duplicated">Flest varianter</option>
                <option value="newest">Nyeste</option>
              </select>

              <button
                type="button"
                className={`flk-btn flk-btn-sm ${scaledOnly ? "flk-btn-primary" : ""}`}
                onClick={() => {
                  const v = !scaledOnly;
                  setScaledOnly(v);
                  runFilter({ scaled_only: v, offset: 0 });
                }}
              >
                Skalerede ×3+
              </button>

              <button
                type="button"
                className={`flk-btn flk-btn-sm ${dedicatedLpOnly ? "flk-btn-primary" : ""}`}
                onClick={() => {
                  const v = !dedicatedLpOnly;
                  setDedicatedLpOnly(v);
                  runFilter({ dedicated_lp_only: v, offset: 0 });
                }}
              >
                Dedikeret LP
              </button>
            </>
          )}
        </div>
      )}

      {/* Grid */}
      {visibleAds.length === 0 ? (
        <div className="flk-card" style={{ textAlign: "center", padding: 28 }}>
          <div style={{ fontWeight: 600 }}>Ingen annoncer matchede dine filtre</div>
          <div className="flk-muted" style={{ fontSize: 12, marginTop: 4 }}>
            Prøv at nulstille søgeord eller vælg et andet format.
          </div>
        </div>
      ) : (
        <div className="flk-ads-grid">
          {visibleAds.map((ad) => (
            <AdCardItem
              key={ad.id}
              ad={ad}
              folders={folders}
              ctx={ctx}
              folderContextId={folder?.id}
              onAfterFolderRemove={(id) => setHiddenIds((prev) => [...prev, id])}
            />
          ))}
        </div>
      )}

      {/* Pagination */}
      {mode === "ads" && totalMatched > limit && (
        <div className="flk-between" style={{ paddingTop: 4 }}>
          <span className="flk-muted" style={{ fontSize: 11.5 }}>
            Viser {offset + 1}–{Math.min(offset + visibleAds.length, totalMatched)} af{" "}
            {totalMatched.toLocaleString("da-DK")}
          </span>
          <div className="flk-row">
            <button
              type="button"
              className="flk-btn flk-btn-sm"
              disabled={offset === 0}
              onClick={() => runFilter({ offset: Math.max(0, offset - limit) })}
            >
              Forrige
            </button>
            <button
              type="button"
              className="flk-btn flk-btn-sm"
              disabled={offset + ads.length >= totalMatched}
              onClick={() => runFilter({ offset: offset + limit })}
            >
              Næste side
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
