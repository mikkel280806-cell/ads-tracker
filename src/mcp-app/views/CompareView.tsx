import React from "react";
import { fmtCompact, type AppActionsContext } from "../types";
import { BrandAvatar } from "./AdsView";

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
    <div className="flk-stack" style={{ gap: 12 }}>
      <div style={{ overflowX: "auto" }}>
        <table className="flk-table">
          <thead>
            <tr>
              <th>Metric</th>
              {shops.map((s) => (
                <th key={s.id}>
                  <button
                    type="button"
                    className="flk-link-btn"
                    style={{ color: "var(--flk-text)", fontWeight: 600 }}
                    onClick={() =>
                      void ctx.callTool("get_shop_intelligence", { brand: s.id })
                    }
                  >
                    <BrandAvatar name={s.name} logoUrl={s.logo_url} />
                    <span>{s.name}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="flk-muted">Active Ads</td>
              {shops.map((s) => (
                <td key={s.id} style={{ fontWeight: 600 }}>
                  {s.active_ads_count.toLocaleString("da-DK")}
                </td>
              ))}
            </tr>
            <tr>
              <td className="flk-muted">Est. Revenue/md</td>
              {shops.map((s) => (
                <td key={s.id} style={{ fontWeight: 600 }}>
                  {s.formatted_revenue}
                </td>
              ))}
            </tr>
            <tr>
              <td className="flk-muted">AOV</td>
              {shops.map((s) => (
                <td key={s.id}>{s.formatted_aov}</td>
              ))}
            </tr>
            <tr>
              <td className="flk-muted">Trafik/md</td>
              {shops.map((s) => (
                <td key={s.id}>{fmtCompact(s.monthly_visits)}</td>
              ))}
            </tr>
            <tr>
              <td className="flk-muted">Trustpilot</td>
              {shops.map((s) => (
                <td key={s.id}>
                  {s.trustpilot_score ? `★ ${s.trustpilot_score.toFixed(1)}` : "—"}
                </td>
              ))}
            </tr>
            <tr>
              <td className="flk-muted">Media (V / I / C)</td>
              {shops.map((s) => (
                <td key={s.id}>
                  {s.media_mix.video} / {s.media_mix.image} / {s.media_mix.carousel}
                </td>
              ))}
            </tr>
            <tr>
              <td className="flk-muted">Offer Stack</td>
              {shops.map((s) => (
                <td key={s.id} style={{ fontSize: 11.5 }}>
                  {s.offer_stack}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {sharedTech.length > 0 && (
        <div className="flk-row flk-wrap" style={{ gap: 5 }}>
          <span className="flk-caption" style={{ marginRight: 4 }}>
            Fælles tech:
          </span>
          {sharedTech.slice(0, 10).map((t) => (
            <span key={t} className="flk-pill">
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
