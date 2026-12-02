import React from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpShopSummary,
} from "../types";
import { IconFlakeMark } from "../icons";
import { BrandAvatar } from "./AdsView";
import { AreaSparkline, StepSparkline } from "./Sparkline";

/**
 * Screenshot 4 — 3-up Compact Brand Scaling Cards (used when <= 3 brands).
 */
export function BrandScalingCards({
  shops,
  ctx,
}: {
  shops: McpShopSummary[];
  ctx: AppActionsContext;
}) {
  return (
    <div className="flk-scale-grid">
      {shops.map((shop) => {
        const hasRev =
          Boolean(shop.formatted_monthly_revenue) &&
          shop.formatted_monthly_revenue !== "—";
        const hasVisits = shop.monthly_visits > 0;
        const growthPct =
          typeof shop.traffic_growth_pct === "number" &&
          shop.traffic_growth_pct > 0
            ? Math.round(shop.traffic_growth_pct)
            : null;
        const vel30 =
          typeof shop.velocity_30d === "number" && shop.velocity_30d > 0
            ? shop.velocity_30d
            : null;

        const leftLabel = hasRev ? "REV/MD" : hasVisits ? "VISITS" : "ADS";
        const leftVal = hasRev
          ? shop.formatted_monthly_revenue.replace(/\/md$/i, "")
          : hasVisits
            ? fmtCompact(shop.monthly_visits)
            : shop.active_ads_count.toLocaleString("da-DK");
        const leftDelta = hasVisits && growthPct ? `↑${growthPct}%` : null;

        const rightLabel =
          leftLabel === "ADS"
            ? shop.trustpilot_score
              ? "RATING"
              : "MARKET"
            : "ADS";
        const rightVal =
          leftLabel === "ADS"
            ? shop.trustpilot_score
              ? `★ ${shop.trustpilot_score.toFixed(1)}`
              : shop.market
            : shop.active_ads_count.toLocaleString("da-DK");
        const rightDelta =
          rightLabel === "ADS" && vel30 ? `+${vel30}` : null;

        return (
          <button
            key={shop.id}
            type="button"
            className="flk-scale-card"
            onClick={() =>
              void ctx.callTool("get_shop_intelligence", { brand: shop.id })
            }
          >
            <div className="flk-scale-body">
              <div className="flk-scale-head">
                <BrandAvatar
                  name={shop.name}
                  logoUrl={shop.logo_url}
                  initials={shop.avatar_initials}
                  color={shop.avatar_color}
                  round
                />
                <div style={{ minWidth: 0 }}>
                  <div className="flk-scale-title">{shop.name}</div>
                  <div className="flk-scale-sub">
                    {shop.category || cleanHost(shop.website_url) || shop.market}
                  </div>
                </div>
              </div>

              <div className="flk-scale-kpis">
                <div className="flk-scale-kpi">
                  <span className="flk-scale-kpi-label">{leftLabel}</span>
                  <div className="flk-scale-kpi-val-row">
                    <span className="flk-scale-kpi-val">{leftVal}</span>
                    {leftDelta && (
                      <span className="flk-scale-delta">{leftDelta}</span>
                    )}
                  </div>
                </div>

                <div className="flk-scale-kpi" style={{ textAlign: "right" }}>
                  <span className="flk-scale-kpi-label">{rightLabel}</span>
                  <div
                    className="flk-scale-kpi-val-row"
                    style={{ justifyContent: "flex-end" }}
                  >
                    <span className="flk-scale-kpi-val">{rightVal}</span>
                    {rightDelta && (
                      <span className="flk-scale-delta">{rightDelta}</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <AreaSparkline
              data={shop.sparkline}
              tone={vel30 || growthPct ? "emerald" : "cobalt"}
              height={24}
            />
          </button>
        );
      })}
    </div>
  );
}

/**
 * Screenshot 3 — Foreplay MCP Brand Velocity Table (used when > 3 brands).
 */
export function BrandVelocityTable({
  shops,
  ctx,
}: {
  shops: McpShopSummary[];
  ctx: AppActionsContext;
}) {
  const anyHasVelocity = shops.some(
    (s) => typeof s.velocity_30d === "number" && s.velocity_30d > 0
  );

  return (
    <div className="flk-vel-table">
      <div className="flk-vel-head">
        <span>Brand</span>
        <span>Active Ads (30D)</span>
      </div>

      {shops.map((shop) => {
        const vel30 =
          typeof shop.velocity_30d === "number" && shop.velocity_30d > 0
            ? shop.velocity_30d
            : null;

        return (
          <button
            key={shop.id}
            type="button"
            className="flk-vel-row"
            onClick={() =>
              void ctx.callTool("get_shop_intelligence", { brand: shop.id })
            }
          >
            <div className="flk-vel-brand">
              <BrandAvatar
                name={shop.name}
                logoUrl={shop.logo_url}
                initials={shop.avatar_initials}
                color={shop.avatar_color}
              />
              <span className="flk-vel-name">{shop.name}</span>
            </div>

            <div className="flk-vel-metrics">
              <span className="flk-vel-count">
                {shop.active_ads_count.toLocaleString("da-DK")}
              </span>
              {vel30 !== null ? (
                <span className="flk-vel-delta">+{vel30}</span>
              ) : anyHasVelocity ? (
                <span className="flk-vel-delta-empty" aria-hidden="true" />
              ) : null}
              <StepSparkline data={shop.sparkline} width={86} height={22} />
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function ShopsView({
  totalMatched,
  filters,
  shops,
  ctx,
}: {
  totalMatched: number;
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

  const contextTitle = filters?.query
    ? `“${filters.query}”`
    : filters?.pixel
      ? `${filters.pixel} brands`
      : filters?.shopify_app
        ? `${filters.shopify_app} brands`
        : filters?.market && filters.market !== "ALL"
          ? `${filters.market} brands`
          : "Brands";

  const countLabel =
    totalMatched > shops.length
      ? `${shops.length} of ${totalMatched.toLocaleString("da-DK")}`
      : `${shops.length} ${shops.length === 1 ? "result" : "results"}`;

  return (
    <div className="flk-stack">
      <div className="flk-context-head">
        <IconFlakeMark size={13} />
        <span className="flk-context-title">{contextTitle}</span>
        <span className="flk-context-sep">•</span>
        <span className="flk-context-meta">{countLabel}</span>
      </div>

      {shops.length <= 3 ? (
        <BrandScalingCards shops={shops} ctx={ctx} />
      ) : (
        <BrandVelocityTable shops={shops} ctx={ctx} />
      )}
    </div>
  );
}
