import React from "react";
import type {
  AppActionsContext,
  McpAdSummary,
  McpFolder,
  McpShopSummary,
} from "../types";
import { AdCardItem, BrandAvatar } from "./AdsView";

export function OverviewView({
  totals,
  topShops,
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
  return (
    <div className="flk-stack" style={{ gap: 16 }}>
      {/* 4 Crisp Inline KPIs */}
      <div className="flk-kpi-strip">
        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() =>
            void ctx.callTool("list_shops", { market: "ALL", limit: 20 })
          }
        >
          <span className="flk-kpi-label">Shops</span>
          <span className="flk-kpi-val">{totals.shops_total}</span>
          <span className="flk-kpi-sub">
            {totals.shops_dk} DK · {totals.shops_us_global} US
          </span>
        </button>

        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() =>
            void ctx.callTool("search_ads", { sort_by: "top", limit: 12 })
          }
        >
          <span className="flk-kpi-label">Unikke Ads</span>
          <span className="flk-kpi-val">
            {totals.unique_ads_total.toLocaleString("da-DK")}
          </span>
          <span className="flk-kpi-sub">
            {totals.by_format.video.toLocaleString("da-DK")} video
          </span>
        </button>

        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() =>
            void ctx.callTool("search_ads", {
              dedicated_lp_only: true,
              limit: 12,
            })
          }
        >
          <span className="flk-kpi-label">Dedikerede LPs</span>
          <span className="flk-kpi-val">
            {totals.by_format.with_dedicated_lp.toLocaleString("da-DK")}
          </span>
          <span className="flk-kpi-sub">
            {totals.by_format.with_transcript} transskriberet
          </span>
        </button>

        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() => void ctx.callTool("list_folders", {})}
        >
          <span className="flk-kpi-label">Mapper</span>
          <span className="flk-kpi-val">{totals.folders_total}</span>
        </button>
      </div>

      {/* Compact Top Shops List */}
      {topShops.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <div className="flk-between">
            <span className="flk-section-label">Top Shops</span>
            {totals.shops_total > topShops.length && (
              <button
                type="button"
                className="flk-link-btn"
                style={{ fontSize: 11.5 }}
                onClick={() =>
                  void ctx.callTool("list_shops", { market: "ALL", limit: 20 })
                }
              >
                Se alle →
              </button>
            )}
          </div>

          <div className="flk-list">
            {topShops.slice(0, 6).map((shop) => (
              <div
                key={shop.id}
                className="flk-list-row flk-list-row-clickable"
                onClick={() =>
                  void ctx.callTool("get_shop_intelligence", { brand: shop.id })
                }
              >
                <div className="flk-row" style={{ gap: 8, minWidth: 0 }}>
                  <BrandAvatar
                    name={shop.name}
                    logoUrl={shop.logo_url}
                    initials={shop.avatar_initials}
                    color={shop.avatar_color}
                  />
                  <span
                    className="flk-truncate"
                    style={{ fontWeight: 600, fontSize: 12.5 }}
                  >
                    {shop.name}
                  </span>
                </div>
                <div
                  className="flk-muted"
                  style={{ fontSize: 11.5, whiteSpace: "nowrap" }}
                >
                  {shop.active_ads_count.toLocaleString("da-DK")} ads ·{" "}
                  {shop.formatted_monthly_revenue}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top Winning Ad Cards */}
      {topAds && topAds.length > 0 && (
        <div className="flk-stack" style={{ gap: 8 }}>
          <span className="flk-section-label">Top Winning Ads</span>
          <div className="flk-ads-grid">
            {topAds.slice(0, 6).map((ad, idx) => (
              <AdCardItem key={ad.id} ad={ad} rank={idx + 1} ctx={ctx} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
