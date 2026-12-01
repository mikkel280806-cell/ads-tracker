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
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>
        Shop Benchmark ({shops.map((s) => s.name).join(" vs. ")})
      </div>

      <div className="flk-card" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table className="flk-shops-table">
            <thead>
              <tr>
                <th>Metric</th>
                {shops.map((s) => (
                  <th key={s.id}>
                    <button
                      type="button"
                      onClick={() => void ctx.callTool("get_shop_intelligence", { brand: s.id })}
                      style={{
                        border: "none",
                        background: "transparent",
                        padding: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontWeight: 700,
                      }}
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
                <td className="flk-muted">Marked</td>
                {shops.map((s) => (
                  <td key={s.id}>
                    <span className="flk-pill">{s.market}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <td className="flk-muted">Aktive Meta Ads</td>
                {shops.map((s) => (
                  <td key={s.id} style={{ fontWeight: 700 }}>
                    {s.active_ads_count.toLocaleString("da-DK")}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="flk-muted">Månedlig Trafik</td>
                {shops.map((s) => (
                  <td key={s.id}>{fmtCompact(s.monthly_visits)}</td>
                ))}
              </tr>
              <tr>
                <td className="flk-muted">Est. Omsætning / md</td>
                {shops.map((s) => (
                  <td key={s.id} style={{ fontWeight: 700 }}>
                    {s.formatted_revenue}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="flk-muted">Est. AOV</td>
                {shops.map((s) => (
                  <td key={s.id}>{s.formatted_aov}</td>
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
                <td className="flk-muted">Media Mix (V / I / C)</td>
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
              <tr>
                <td className="flk-muted">Målgruppe</td>
                {shops.map((s) => (
                  <td key={s.id} style={{ fontSize: 11.5 }}>
                    {s.audience_headline || "—"}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Shared Tech Stack */}
      <div className="flk-card">
        <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
          Fælles Tech Stack på tværs af de valgte shops
        </div>
        <div className="flk-row" style={{ flexWrap: "wrap" }}>
          {techOverlap.shared_pixels.map((px) => (
            <span key={px} className="flk-pill flk-pill-cobalt">
              {px}
            </span>
          ))}
          {techOverlap.shared_shopify_apps.map((app) => (
            <span key={app} className="flk-pill">
              {app}
            </span>
          ))}
          {techOverlap.shared_pixels.length === 0 &&
            techOverlap.shared_shopify_apps.length === 0 && (
              <span className="flk-muted">Intet direkte overlap fundet.</span>
            )}
        </div>
      </div>
    </div>
  );
}
