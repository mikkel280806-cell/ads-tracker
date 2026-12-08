import React from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpFolder,
  type McpShopDetail,
} from "../types";
import { IconExternal } from "../icons";
import { AdCardItem, BrandAvatar } from "./AdsView";
import { AreaSparkline, resolveSparklineTone } from "./Sparkline";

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

  const vel30 =
    typeof shop.velocity_30d === "number" && shop.velocity_30d > 0
      ? shop.velocity_30d
      : null;
  const rawGrowth =
    typeof shop.traffic_growth_pct === "number" &&
    Number.isFinite(shop.traffic_growth_pct) &&
    shop.traffic_growth_pct !== 0
      ? Math.round(shop.traffic_growth_pct)
      : null;

  const tone = resolveSparklineTone({
    growthPct: shop.traffic_growth_pct,
    velocity30d: shop.velocity_30d,
    sparkline: shop.sparkline,
  });

  const fourthLabel = shop.trustpilot ? "TRUSTPILOT" : "VISITS/MD";
  const fourthValue = shop.trustpilot
    ? `★ ${shop.trustpilot.score.toFixed(1)}`
    : fmtCompact(shop.monthly_visits);

  return (
    <div className="flk-stack" style={{ gap: 12 }}>
      {/* Unified Elevated Hero Brand Card */}
      <section className="flk-card flk-shop-hero">
        <div className="flk-shop-hero-body">
          <div className="flk-between flk-wrap">
            <div className="flk-row" style={{ gap: 10, minWidth: 0 }}>
              <BrandAvatar
                round
                size="lg"
                name={shop.name}
                logoUrl={shop.logo_url}
                websiteUrl={shop.website_url}
                initials={shop.avatar_initials}
                color={shop.avatar_color}
              />
              <div style={{ minWidth: 0 }}>
                <div className="flk-row" style={{ gap: 6 }}>
                  <span
                    className="flk-truncate"
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      letterSpacing: "-0.02em",
                      color: "var(--flk-text)",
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
                className="flk-pill flk-pill-btn"
                onClick={() => ctx.openLink(shop.meta_ad_library_url!)}
              >
                <span>Meta Library</span>
                <IconExternal size={10} />
              </button>
            )}
          </div>

          <div className="flk-shop-hero-kpis">
            <div className="flk-brand-kpi">
              <span className="flk-brand-kpi-label">Active Ads</span>
              <div className="flk-brand-kpi-val-row">
                <span className="flk-kpi-val">
                  {shop.active_ads_count.toLocaleString("da-DK")}
                </span>
                {vel30 !== null && (
                  <span className="flk-brand-delta">+{vel30}</span>
                )}
              </div>
            </div>

            <div className="flk-brand-kpi">
              <span className="flk-brand-kpi-label">Est. Rev/md</span>
              <div className="flk-brand-kpi-val-row">
                <span className="flk-kpi-val">{revLabel}</span>
                {rawGrowth !== null && (
                  <span
                    className={
                      rawGrowth < 0 ? "flk-brand-delta-neg" : "flk-brand-delta"
                    }
                  >
                    {rawGrowth > 0 ? `↑${rawGrowth}%` : `↓${Math.abs(rawGrowth)}%`}
                  </span>
                )}
              </div>
            </div>

            <div className="flk-brand-kpi">
              <span className="flk-brand-kpi-label">AOV</span>
              <div className="flk-brand-kpi-val-row">
                <span className="flk-kpi-val">
                  {shop.revenue_estimate.formatted_aov || "—"}
                </span>
              </div>
            </div>

            <div className="flk-brand-kpi">
              <span className="flk-brand-kpi-label">{fourthLabel}</span>
              <div className="flk-brand-kpi-val-row">
                <span className="flk-kpi-val">{fourthValue}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flk-brand-chart-wrap">
          <AreaSparkline data={shop.sparkline} tone={tone} height={40} />
        </div>
      </section>

      {/* Offer Stack + Top Tech Card */}
      {(shop.offer_strategy.primary_stack || techPills.length > 0) && (
        <section className="flk-card flk-card-pad-sm">
          <div className="flk-stack" style={{ gap: 7 }}>
            {shop.offer_strategy.primary_stack && (
              <div style={{ fontSize: 12, lineHeight: 1.4 }}>
                <span className="flk-muted">Offer stack: </span>
                <span style={{ fontWeight: 550, color: "var(--flk-text)" }}>
                  {shop.offer_strategy.primary_stack}
                </span>
              </div>
            )}
            {techPills.length > 0 && (
              <div className="flk-row flk-wrap" style={{ gap: 5 }}>
                {techPills.map((item) => (
                  <span key={item} className="flk-pill">
                    {item}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Top Ads Grid */}
      {shop.top_5_ads.length > 0 && (
        <div className="flk-stack" style={{ gap: 7 }}>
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
