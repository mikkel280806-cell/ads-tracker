import React from "react";
import type {
  AppActionsContext,
  McpAdSummary,
  McpFolder,
  McpShopSummary,
} from "../types";
import { IconFlakeMark } from "../icons";
import { AdCardItem } from "./AdsView";
import { BrandVelocityTable } from "./ShopsView";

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
    <div className="flk-stack" style={{ gap: 12 }}>
      <div className="flk-context-head">
        <IconFlakeMark size={13} />
        <span className="flk-context-title">Flake catalog</span>
        <span className="flk-context-sep">•</span>
        <span className="flk-context-meta">
          {totals.shops_total} brands ·{" "}
          {totals.unique_ads_total.toLocaleString("da-DK")} ads
        </span>
      </div>

      {/* 4 Crisp Inline KPIs */}
      <div className="flk-kpi-strip">
        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() =>
            void ctx.callTool("list_shops", { market: "ALL", limit: 8 })
          }
        >
          <span className="flk-kpi-label">Brands</span>
          <span className="flk-kpi-val">{totals.shops_total}</span>
          <span className="flk-kpi-sub">
            {totals.shops_dk} DK · {totals.shops_us_global} US
          </span>
        </button>

        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() =>
            void ctx.callTool("search_ads", { sort_by: "top", limit: 8 })
          }
        >
          <span className="flk-kpi-label">Unique Ads</span>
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
              limit: 8,
            })
          }
        >
          <span className="flk-kpi-label">Dedicated LPs</span>
          <span className="flk-kpi-val">
            {totals.by_format.with_dedicated_lp.toLocaleString("da-DK")}
          </span>
          <span className="flk-kpi-sub">
            {totals.by_format.with_transcript} transcripts
          </span>
        </button>

        <button
          type="button"
          className="flk-kpi-item flk-kpi-item-btn"
          onClick={() => void ctx.callTool("list_folders", {})}
        >
          <span className="flk-kpi-label">Folders</span>
          <span className="flk-kpi-val">{totals.folders_total}</span>
        </button>
      </div>

      {/* Foreplay-style Compact Brand Table */}
      {topShops.length > 0 && (
        <div className="flk-stack" style={{ gap: 4 }}>
          <div className="flk-between">
            <span className="flk-section-label">Top Brands</span>
            {totals.shops_total > topShops.length && (
              <button
                type="button"
                className="flk-link-btn"
                style={{ fontSize: 11 }}
                onClick={() =>
                  void ctx.callTool("list_shops", { market: "ALL", limit: 8 })
                }
              >
                Se alle →
              </button>
            )}
          </div>
          <BrandVelocityTable shops={topShops.slice(0, 5)} ctx={ctx} />
        </div>
      )}

      {/* Compact Portrait Strip of Top Winning Ads */}
      {topAds && topAds.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <span className="flk-section-label">Top Ads</span>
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
