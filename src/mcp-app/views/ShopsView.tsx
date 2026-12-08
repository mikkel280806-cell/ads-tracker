import React, { useState } from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpShopSummary,
} from "../types";
import { BrandAvatar } from "./AdsView";
import { AreaSparkline, resolveSparklineTone } from "./Sparkline";

/**
 * Image-4 style Brand Chart Card:
 * Clean white/dark-obsidian elevated card with avatar + title + subtitle,
 * two left-aligned bold KPI columns with subtle growth deltas,
 * and a silky gradient-filled AreaSparkline along the bottom.
 */
export function BrandCardItem({
  shop,
  footnote,
  ctx,
}: {
  shop: McpShopSummary;
  footnote?: string | null;
  ctx: AppActionsContext;
}) {
  const hasRev =
    Boolean(shop.formatted_monthly_revenue) &&
    shop.formatted_monthly_revenue !== "—";
  const hasVisits = shop.monthly_visits > 0;
  const rawGrowth =
    typeof shop.traffic_growth_pct === "number" &&
    Number.isFinite(shop.traffic_growth_pct) &&
    shop.traffic_growth_pct !== 0
      ? Math.round(shop.traffic_growth_pct)
      : null;
  const vel30 =
    typeof shop.velocity_30d === "number" && shop.velocity_30d > 0
      ? shop.velocity_30d
      : null;

  const leftLabel = hasRev ? "EST. REV/MD" : hasVisits ? "VISITS/MD" : "ACTIVE ADS";
  const leftVal = hasRev
    ? shop.formatted_monthly_revenue.replace(/\/md$/i, "")
    : hasVisits
      ? fmtCompact(shop.monthly_visits)
      : shop.active_ads_count.toLocaleString("da-DK");
  const leftDelta =
    leftLabel === "ACTIVE ADS"
      ? vel30
        ? `+${vel30}`
        : null
      : rawGrowth !== null
        ? rawGrowth > 0
          ? `↑${rawGrowth}%`
          : `↓${Math.abs(rawGrowth)}%`
        : null;
  const leftDeltaNeg = leftLabel !== "ACTIVE ADS" && rawGrowth !== null && rawGrowth < 0;

  const rightLabel =
    leftLabel === "ACTIVE ADS"
      ? shop.trustpilot_score
        ? "TRUSTPILOT"
        : "MARKET"
      : "ACTIVE ADS";
  const rightVal =
    leftLabel === "ACTIVE ADS"
      ? shop.trustpilot_score
        ? `★ ${shop.trustpilot_score.toFixed(1)}`
        : shop.market
      : shop.active_ads_count.toLocaleString("da-DK");
  const rightDelta = rightLabel === "ACTIVE ADS" && vel30 ? `+${vel30}` : null;

  const tone = resolveSparklineTone({
    growthPct: shop.traffic_growth_pct,
    velocity30d: shop.velocity_30d,
    sparkline: shop.sparkline,
  });

  return (
    <button
      type="button"
      className="flk-card flk-card-interactive flk-brand-card"
      onClick={() =>
        void ctx.callTool("get_shop_intelligence", { brand: shop.id })
      }
    >
      <div className="flk-brand-body">
        <div className="flk-brand-head">
          <BrandAvatar
            name={shop.name}
            logoUrl={shop.logo_url}
            websiteUrl={shop.website_url}
            initials={shop.avatar_initials}
            color={shop.avatar_color}
            size="md"
            round
          />
          <div style={{ minWidth: 0 }}>
            <div className="flk-brand-title">{shop.name}</div>
            <div className="flk-brand-sub">
              {shop.category || cleanHost(shop.website_url) || shop.market}
            </div>
          </div>
        </div>

        <div className="flk-brand-kpis">
          <div className="flk-brand-kpi">
            <span className="flk-brand-kpi-label">{leftLabel}</span>
            <div className="flk-brand-kpi-val-row">
              <span className="flk-brand-kpi-val">{leftVal}</span>
              {leftDelta && (
                <span
                  className={
                    leftDeltaNeg ? "flk-brand-delta-neg" : "flk-brand-delta"
                  }
                >
                  {leftDelta}
                </span>
              )}
            </div>
          </div>

          <div className="flk-brand-kpi">
            <span className="flk-brand-kpi-label">{rightLabel}</span>
            <div className="flk-brand-kpi-val-row">
              <span className="flk-brand-kpi-val">{rightVal}</span>
              {rightDelta && <span className="flk-brand-delta">{rightDelta}</span>}
            </div>
          </div>
        </div>

        {footnote && <div className="flk-brand-footnote">{footnote}</div>}
      </div>

      <div className="flk-brand-chart-wrap">
        <AreaSparkline data={shop.sparkline} tone={tone} height={38} />
      </div>
    </button>
  );
}

export function BrandCardsGrid({
  shops,
  footnotes,
  initialLimit,
  ctx,
}: {
  shops: McpShopSummary[];
  footnotes?: Record<string, string | null>;
  initialLimit?: number;
  ctx: AppActionsContext;
}) {
  const [expanded, setExpanded] = useState(false);

  const visibleShops =
    !expanded && initialLimit && shops.length > initialLimit
      ? shops.slice(0, initialLimit)
      : shops;

  const gridClass = [
    "flk-brand-grid",
    visibleShops.length >= 2 ? "flk-brand-grid-rail" : "flk-brand-grid-1",
    visibleShops.length === 2 ? "flk-brand-grid-2" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flk-stack" style={{ gap: 10 }}>
      <div className={gridClass}>
        {visibleShops.map((shop) => (
          <BrandCardItem
            key={shop.id}
            shop={shop}
            footnote={footnotes?.[shop.id]}
            ctx={ctx}
          />
        ))}
      </div>

      {initialLimit && shops.length > initialLimit && !expanded && (
        <div className="flk-more-wrap">
          <button
            type="button"
            className="flk-more-btn"
            onClick={() => setExpanded(true)}
          >
            Vis alle ({shops.length})
          </button>
        </div>
      )}
    </div>
  );
}

export function ShopsView({
  shops,
  ctx,
}: {
  totalMatched?: number;
  filters?: {
    market?: string;
    query?: string;
    pixel?: string;
    shopify_app?: string;
    sort_by?: string;
  };
  shops: McpShopSummary[];
  ctx: AppActionsContext;
}) {
  if (shops.length === 0) {
    return (
      <div className="flk-caption" style={{ padding: "8px 2px" }}>
        Ingen brands fundet.
      </div>
    );
  }

  return <BrandCardsGrid shops={shops} initialLimit={6} ctx={ctx} />;
}
