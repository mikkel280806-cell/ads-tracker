import React from "react";
import { cleanHost, fmtCompact, type AppActionsContext } from "../types";
import { IconFlakeMark } from "../icons";
import { BrandAvatar } from "./AdsView";
import { AreaSparkline } from "./Sparkline";

export function CompareView({
  shops,
  techOverlap,
  ctx,
}: {
  shops: Array<{
    id: string;
    name: string;
    website_url: string;
    logo_url?: string | null;
    market: string;
    category?: string | null;
    active_ads_count: number;
    unique_ads_in_db: number;
    monthly_visits: number;
    est_monthly_revenue_dkk: number;
    formatted_revenue: string;
    formatted_aov: string;
    trustpilot_score?: number | null;
    trustpilot_reviews?: number | null;
    media_mix: { video: number; image: number; carousel: number };
    offer_stack: string;
    audience_headline?: string | null;
    pixels: string[];
    shopify_apps: string[];
    velocity_30d?: number | null;
    sparkline?: number[];
  }>;
  techOverlap: {
    shared_pixels: string[];
    shared_shopify_apps: string[];
  };
  ctx: AppActionsContext;
}) {
  const sharedTech = [
    ...techOverlap.shared_pixels,
    ...techOverlap.shared_shopify_apps,
  ];

  return (
    <div className="flk-stack" style={{ gap: 10 }}>
      <div className="flk-context-head">
        <IconFlakeMark size={13} />
        <span className="flk-context-title">Brand comparison</span>
        <span className="flk-context-sep">•</span>
        <span className="flk-context-meta">{shops.length} brands</span>
      </div>

      {/* Screenshot 4-style compact horizontal scaling cards */}
      <div className="flk-scale-grid">
        {shops.map((s) => {
          const hasRev = Boolean(s.formatted_revenue && s.formatted_revenue !== "—");
          const vel30 =
            typeof s.velocity_30d === "number" && s.velocity_30d > 0
              ? s.velocity_30d
              : null;

          const subParts = [
            s.formatted_aov && s.formatted_aov !== "—" ? `AOV ${s.formatted_aov}` : null,
            s.monthly_visits > 0 ? `${fmtCompact(s.monthly_visits)} visits` : null,
            s.trustpilot_score ? `★ ${s.trustpilot_score.toFixed(1)}` : null,
          ].filter(Boolean);

          return (
            <button
              key={s.id}
              type="button"
              className="flk-scale-card"
              onClick={() =>
                void ctx.callTool("get_shop_intelligence", { brand: s.id })
              }
            >
              <div className="flk-scale-body">
                <div className="flk-scale-head">
                  <BrandAvatar name={s.name} logoUrl={s.logo_url} round />
                  <div style={{ minWidth: 0 }}>
                    <div className="flk-scale-title">{s.name}</div>
                    <div className="flk-scale-sub">
                      {s.category || cleanHost(s.website_url) || s.market}
                    </div>
                  </div>
                </div>

                <div className="flk-scale-kpis">
                  <div className="flk-scale-kpi">
                    <span className="flk-scale-kpi-label">
                      {hasRev ? "REV/MD" : "VISITS"}
                    </span>
                    <div className="flk-scale-kpi-val-row">
                      <span className="flk-scale-kpi-val">
                        {hasRev
                          ? s.formatted_revenue.replace(/\/md$/i, "")
                          : fmtCompact(s.monthly_visits)}
                      </span>
                    </div>
                  </div>

                  <div className="flk-scale-kpi" style={{ textAlign: "right" }}>
                    <span className="flk-scale-kpi-label">ADS</span>
                    <div
                      className="flk-scale-kpi-val-row"
                      style={{ justifyContent: "flex-end" }}
                    >
                      <span className="flk-scale-kpi-val">
                        {s.active_ads_count.toLocaleString("da-DK")}
                      </span>
                      {vel30 !== null && (
                        <span className="flk-scale-delta">+{vel30}</span>
                      )}
                    </div>
                  </div>
                </div>

                {(subParts.length > 0 || s.offer_stack) && (
                  <div className="flk-scale-footnote">
                    {subParts.length > 0 ? subParts.join(" · ") : s.offer_stack}
                  </div>
                )}
              </div>

              <AreaSparkline
                data={s.sparkline}
                tone={vel30 ? "emerald" : "cobalt"}
                height={22}
              />
            </button>
          );
        })}
      </div>

      {sharedTech.length > 0 && (
        <div className="flk-caption flk-truncate">
          Fælles tech: {sharedTech.slice(0, 8).join(" · ")}
        </div>
      )}
    </div>
  );
}
