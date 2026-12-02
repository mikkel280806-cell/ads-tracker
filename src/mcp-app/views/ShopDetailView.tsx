import React from "react";
import {
  cleanHost,
  type AppActionsContext,
  type McpFolder,
  type McpShopDetail,
} from "../types";
import { IconExternal } from "../icons";
import { AdCardItem, BrandAvatar } from "./AdsView";

export function ShopDetailView({
  shop,
  ctx,
}: {
  shop: McpShopDetail;
  folders?: McpFolder[];
  ctx: AppActionsContext;
}) {
  const techPills = [...shop.pixels, ...shop.shopify_apps].slice(0, 6);
  const revLabel =
    shop.revenue_estimate.formatted_revenue &&
    shop.revenue_estimate.formatted_revenue !== "—"
      ? shop.revenue_estimate.formatted_revenue.replace(/\/md$/i, "")
      : "—";

  return (
    <div className="flk-stack" style={{ gap: 11 }}>
      {/* Compact Header */}
      <div className="flk-between flk-wrap">
        <div className="flk-row" style={{ gap: 8, minWidth: 0 }}>
          <BrandAvatar
            name={shop.name}
            logoUrl={shop.logo_url}
            initials={shop.avatar_initials}
            color={shop.avatar_color}
          />
          <div style={{ minWidth: 0 }}>
            <div className="flk-row" style={{ gap: 6 }}>
              <span
                className="flk-truncate"
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  letterSpacing: "-0.02em",
                }}
              >
                {shop.name}
              </span>
              <span className="flk-pill">{shop.market}</span>
            </div>
            {shop.website_url && (
              <button
                type="button"
                className="flk-link-btn"
                style={{ fontSize: 11 }}
                onClick={() => ctx.openLink(shop.website_url)}
              >
                <span>{cleanHost(shop.website_url)}</span>
                <IconExternal size={10} />
              </button>
            )}
          </div>
        </div>

        {shop.meta_ad_library_url && (
          <button
            type="button"
            className="flk-link-btn"
            style={{ fontSize: 11 }}
            onClick={() => ctx.openLink(shop.meta_ad_library_url!)}
          >
            <span>Meta Library</span>
            <IconExternal size={10} />
          </button>
        )}
      </div>

      {/* 4 Crisp Inline KPIs */}
      <div className="flk-kpi-strip">
        <div className="flk-kpi-item">
          <span className="flk-kpi-label">Active Ads</span>
          <span className="flk-kpi-val">
            {shop.active_ads_count.toLocaleString("da-DK")}
          </span>
        </div>
        <div className="flk-kpi-item">
          <span className="flk-kpi-label">Est. Rev/md</span>
          <span className="flk-kpi-val">{revLabel}</span>
        </div>
        <div className="flk-kpi-item">
          <span className="flk-kpi-label">AOV</span>
          <span className="flk-kpi-val">
            {shop.revenue_estimate.formatted_aov || "—"}
          </span>
        </div>
        <div className="flk-kpi-item">
          <span className="flk-kpi-label">Trustpilot</span>
          <span className="flk-kpi-val">
            {shop.trustpilot ? `★ ${shop.trustpilot.score.toFixed(1)}` : "—"}
          </span>
        </div>
      </div>

      {/* Compact 1-liner Offer Stack + Top Tech */}
      {(shop.offer_strategy.primary_stack || techPills.length > 0) && (
        <div className="flk-stack" style={{ gap: 5 }}>
          {shop.offer_strategy.primary_stack && (
            <div className="flk-truncate" style={{ fontSize: 11.5 }}>
              <span className="flk-muted">Offer stack: </span>
              <span style={{ fontWeight: 500 }}>
                {shop.offer_strategy.primary_stack}
              </span>
            </div>
          )}
          {techPills.length > 0 && (
            <div className="flk-row flk-wrap" style={{ gap: 4 }}>
              {techPills.map((item) => (
                <span key={item} className="flk-pill">
                  {item}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Compact 3-col Portrait Strip of Top Ads */}
      {shop.top_5_ads.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <div className="flk-between">
            <span className="flk-section-label">Top Ads</span>
            {shop.active_ads_count > shop.top_5_ads.length && (
              <button
                type="button"
                className="flk-link-btn"
                style={{ fontSize: 11 }}
                onClick={() =>
                  void ctx.callTool("search_ads", {
                    brand: shop.id,
                    sort_by: "top",
                    limit: 8,
                  })
                }
              >
                Se alle →
              </button>
            )}
          </div>

          <div className="flk-ads-grid">
            {shop.top_5_ads.map((ad, idx) => (
              <AdCardItem key={ad.id} ad={ad} rank={idx + 1} ctx={ctx} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
