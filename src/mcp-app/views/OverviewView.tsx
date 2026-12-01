import React, { useState } from "react";
import {
  fmtCompact,
  type AppActionsContext,
  type McpAdSummary,
  type McpFolder,
  type McpShopSummary,
} from "../types";
import { IconFolder, IconPlus, IconRadar, IconStore } from "../icons";
import { BrandAvatar, AdCardItem } from "./AdsView";

export function OverviewView({
  totals,
  topShops,
  folders,
  topAds,
  ctx,
}: {
  totals: {
    shops_total: number;
    shops_dk: number;
    shops_us_global: number;
    unique_ads_total: number;
    unique_ads_dk: number;
    unique_ads_us_global: number;
    folders_total: number;
    by_format: {
      video: number;
      image: number;
      carousel: number;
      with_transcript: number;
      with_dedicated_lp: number;
    };
  };
  topShops: McpShopSummary[];
  folders: McpFolder[];
  topAds?: McpAdSummary[];
  ctx: AppActionsContext;
}) {
  const [scoutQuery, setScoutQuery] = useState("");
  const totalFmt = Math.max(
    1,
    totals.by_format.video + totals.by_format.image + totals.by_format.carousel
  );
  const videoPct = Math.round((totals.by_format.video / totalFmt) * 100);
  const imagePct = Math.round((totals.by_format.image / totalFmt) * 100);
  const carPct = Math.max(0, 100 - videoPct - imagePct);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Quick Scout Bar */}
      <form
        className="flk-card-sub flk-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!scoutQuery.trim()) return;
          void ctx.callTool("scout_brand", {
            query: scoutQuery.trim(),
            fetch_ads: true,
            save_to_catalog: false,
          });
        }}
      >
        <input
          className="flk-input"
          style={{ flex: 1 }}
          placeholder="Scout et nyt brand eller domæne live (fx thenap.dk eller cushionlab.com)..."
          value={scoutQuery}
          onChange={(e) => setScoutQuery(e.target.value)}
        />
        <button type="submit" className="flk-btn flk-btn-primary">
          <IconPlus size={13} />
          Scout Brand
        </button>
      </form>

      {/* KPI Cards */}
      <div className="flk-kpi-grid">
        <div
          className="flk-card flk-shop-row"
          onClick={() => void ctx.callTool("list_shops", { market: "ALL", limit: 25 })}
        >
          <div className="flk-kpi-label">Trackede Shops</div>
          <div className="flk-kpi-val">{totals.shops_total}</div>
          <div className="flk-kpi-sub">
            {totals.shops_dk} DK · {totals.shops_us_global} US/Global
          </div>
        </div>

        <div
          className="flk-card flk-shop-row"
          onClick={() => void ctx.callTool("search_ads", { limit: 16 })}
        >
          <div className="flk-kpi-label">Unikke Meta Ads</div>
          <div className="flk-kpi-val">{totals.unique_ads_total.toLocaleString("da-DK")}</div>
          <div className="flk-kpi-sub">
            {totals.unique_ads_dk.toLocaleString("da-DK")} DK ·{" "}
            {totals.unique_ads_us_global.toLocaleString("da-DK")} US
          </div>
        </div>

        <div
          className="flk-card flk-shop-row"
          onClick={() =>
            void ctx.callTool("search_ads", { dedicated_lp_only: true, limit: 16 })
          }
        >
          <div className="flk-kpi-label">Dedikerede LPs</div>
          <div className="flk-kpi-val">
            {totals.by_format.with_dedicated_lp.toLocaleString("da-DK")}
          </div>
          <div className="flk-kpi-sub">
            {totals.by_format.with_transcript} transskriberede videoer
          </div>
        </div>

        <div
          className="flk-card flk-shop-row"
          onClick={() => void ctx.callTool("list_folders", {})}
        >
          <div className="flk-kpi-label">Swipe Mapper</div>
          <div className="flk-kpi-val">{totals.folders_total}</div>
          <div className="flk-kpi-sub">Klik for at administrere</div>
        </div>
      </div>

      {/* Media Format Distribution */}
      <div className="flk-card">
        <div className="flk-between" style={{ marginBottom: 8 }}>
          <span style={{ fontWeight: 700, fontSize: 12.5 }}>Format-fordeling på tværs af kataloget</span>
          <span className="flk-muted" style={{ fontSize: 11.5 }}>
            Video {videoPct}% · Image {imagePct}% · Carousel {carPct}%
          </span>
        </div>
        <div
          style={{
            height: 8,
            borderRadius: 999,
            overflow: "hidden",
            display: "flex",
            background: "var(--flk-bg-tert)",
          }}
        >
          <div style={{ width: `${videoPct}%`, background: "#0027eb" }} />
          <div style={{ width: `${imagePct}%`, background: "#64748b" }} />
          <div style={{ width: `${carPct}%`, background: "#cbd5e1" }} />
        </div>
      </div>

      {/* Top 10 Shops */}
      <div className="flk-card">
        <div className="flk-between" style={{ marginBottom: 8 }}>
          <div className="flk-row" style={{ fontWeight: 700, fontSize: 13 }}>
            <IconStore size={14} />
            Top 10 Shops efter aktive Meta Ads
          </div>
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            onClick={() => void ctx.callTool("list_shops", { market: "ALL", limit: 25 })}
          >
            Se alle {totals.shops_total}
          </button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="flk-shops-table">
            <thead>
              <tr>
                <th>Shop</th>
                <th>Marked</th>
                <th>Live Ads</th>
                <th>Trafik / md</th>
                <th>Est. Omsætning</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {topShops.map((shop) => (
                <tr
                  key={shop.id}
                  className="flk-shop-row"
                  onClick={() =>
                    void ctx.callTool("get_shop_intelligence", { brand: shop.id })
                  }
                >
                  <td>
                    <div className="flk-row">
                      <BrandAvatar
                        name={shop.name}
                        logoUrl={shop.logo_url}
                        initials={shop.avatar_initials}
                        color={shop.avatar_color}
                      />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 12.5 }}>{shop.name}</div>
                        <div className="flk-muted" style={{ fontSize: 11 }}>
                          {shop.category}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="flk-pill">{shop.market}</span>
                  </td>
                  <td style={{ fontWeight: 700 }}>
                    {shop.active_ads_count.toLocaleString("da-DK")}
                  </td>
                  <td>{fmtCompact(shop.monthly_visits)}</td>
                  <td style={{ fontWeight: 600 }}>{shop.formatted_monthly_revenue}</td>
                  <td style={{ textAlign: "right" }}>
                    <span className="flk-btn flk-btn-sm">Åbn →</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Top Winning Ads preview if available */}
      {topAds && topAds.length > 0 && (
        <div className="flk-card">
          <div className="flk-between" style={{ marginBottom: 8 }}>
            <div className="flk-row" style={{ fontWeight: 700, fontSize: 13 }}>
              <IconRadar size={14} />
              Udvalgte Winning Ads lige nu
            </div>
            <button
              type="button"
              className="flk-btn flk-btn-sm"
              onClick={() => void ctx.callTool("get_winning_ads_leaderboard", { limit: 16 })}
            >
              Åbn Leaderboard
            </button>
          </div>
          <div className="flk-ads-grid">
            {topAds.slice(0, 4).map((ad) => (
              <AdCardItem key={ad.id} ad={ad} folders={folders} ctx={ctx} />
            ))}
          </div>
        </div>
      )}

      {/* Folders quick strip */}
      {folders.length > 0 && (
        <div className="flk-card">
          <div className="flk-between" style={{ marginBottom: 8 }}>
            <div className="flk-row" style={{ fontWeight: 700, fontSize: 13 }}>
              <IconFolder size={14} />
              Dine Swipe-File Mapper
            </div>
            <button
              type="button"
              className="flk-btn flk-btn-sm"
              onClick={() => void ctx.callTool("list_folders", {})}
            >
              Administrer mapper
            </button>
          </div>
          <div className="flk-row" style={{ flexWrap: "wrap" }}>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                className="flk-btn"
                onClick={() => void ctx.callTool("get_folder_ads", { folder_id: f.id })}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 999,
                    backgroundColor: f.accent_color || "#0027eb",
                  }}
                />
                {f.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
