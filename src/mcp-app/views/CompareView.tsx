import React from "react";
import { fmtCompact, type AppActionsContext, type McpShopSummary } from "../types";
import { BrandCardsGrid } from "./ShopsView";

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
  ].slice(0, 8);

  const mappedShops: McpShopSummary[] = shops.map((s) => ({
    id: s.id,
    name: s.name,
    website_url: s.website_url,
    market: s.market,
    category: s.category || "",
    is_shopify: true,
    logo_url: s.logo_url,
    active_ads_count: s.active_ads_count,
    monthly_visits: s.monthly_visits,
    est_monthly_revenue_dkk: s.est_monthly_revenue_dkk,
    formatted_monthly_revenue: s.formatted_revenue,
    estimated_aov_dkk: s.formatted_aov,
    trustpilot_score: s.trustpilot_score,
    trustpilot_reviews: s.trustpilot_reviews,
    pixels_count: s.pixels.length,
    shopify_apps_count: s.shopify_apps.length,
    pixels: s.pixels,
    shopify_apps: s.shopify_apps,
    discovered_funnels_count: 0,
    velocity_30d: s.velocity_30d,
    sparkline: s.sparkline,
  }));

  const footnotes: Record<string, string | null> = {};
  for (const s of shops) {
    const parts = [
      s.formatted_aov && s.formatted_aov !== "—" ? `AOV ${s.formatted_aov}` : null,
      s.monthly_visits > 0 ? `${fmtCompact(s.monthly_visits)} visits` : null,
      s.trustpilot_score ? `★ ${s.trustpilot_score.toFixed(1)}` : null,
    ].filter(Boolean);
    footnotes[s.id] = parts.length > 0 ? parts.join(" · ") : s.offer_stack || null;
  }

  return (
    <div className="flk-stack" style={{ gap: 10 }}>
      <BrandCardsGrid shops={mappedShops} footnotes={footnotes} ctx={ctx} />

      {sharedTech.length > 0 && (
        <section className="flk-card flk-card-pad-sm">
          <div className="flk-stack" style={{ gap: 6 }}>
            <span className="flk-section-label">Fælles tech</span>
            <div className="flk-row flk-wrap" style={{ gap: 5 }}>
              {sharedTech.map((tech) => (
                <span key={tech} className="flk-pill">
                  {tech}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
