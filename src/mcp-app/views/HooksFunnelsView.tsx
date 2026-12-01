import React, { useState } from "react";
import { cleanHost, type AppActionsContext } from "../types";
import { IconCheck, IconCopy, IconExternal, IconGlobe } from "../icons";

export function HooksFunnelsView({
  scope,
  totalAdsScanned,
  spokenHooks,
  dedicatedLandingPages,
  discoveredSitemapFunnels,
  ctx,
}: {
  scope: { brand_id?: string; brand_name?: string; market?: string };
  totalAdsScanned: number;
  spokenHooks: Array<{
    ad_id: string;
    brand_name: string;
    hook: string;
    active_days: number;
    duplicated_count: number;
    brand_rank?: number | null;
    media_type: string;
  }>;
  dedicatedLandingPages: Array<{
    url: string;
    path: string;
    funnel_type: string;
    ads_count: number;
    total_variants: number;
    brands: string[];
    sample_ad_ids: string[];
  }>;
  discoveredSitemapFunnels?: Array<{
    path: string;
    url: string;
    title?: string;
    kind: string;
  }>;
  ctx: AppActionsContext;
}) {
  const [tab, setTab] = useState<"hooks" | "lps" | "sitemap">("hooks");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyHook = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((p) => (p === id ? null : p)), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="flk-between" style={{ flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>
            {scope.brand_name ? `${scope.brand_name} — Hooks & Funnels` : `Hooks & Funnels (${scope.market || "ALL"})`}
          </div>
          <div className="flk-muted" style={{ fontSize: 12 }}>
            {totalAdsScanned} annoncer scannet · {spokenHooks.length} spoken hooks · {dedicatedLandingPages.length} dedikerede LPs
          </div>
        </div>

        <div className="flk-row">
          <button
            type="button"
            className={`flk-btn flk-btn-sm ${tab === "hooks" ? "flk-btn-primary" : ""}`}
            onClick={() => setTab("hooks")}
          >
            0–3s Hooks ({spokenHooks.length})
          </button>
          <button
            type="button"
            className={`flk-btn flk-btn-sm ${tab === "lps" ? "flk-btn-primary" : ""}`}
            onClick={() => setTab("lps")}
          >
            Ad Landing Pages ({dedicatedLandingPages.length})
          </button>
          {discoveredSitemapFunnels && discoveredSitemapFunnels.length > 0 && (
            <button
              type="button"
              className={`flk-btn flk-btn-sm ${tab === "sitemap" ? "flk-btn-primary" : ""}`}
              onClick={() => setTab("sitemap")}
            >
              Skjulte Funnels ({discoveredSitemapFunnels.length})
            </button>
          )}
        </div>
      </div>

      {tab === "hooks" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {spokenHooks.length === 0 ? (
            <div className="flk-card flk-muted">Ingen spoken 0–3s hooks fundet i dette scope.</div>
          ) : (
            spokenHooks.map((h) => (
              <div key={h.ad_id} className="flk-card flk-between" style={{ flexWrap: "wrap", gap: 8 }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div className="flk-row" style={{ gap: 6, marginBottom: 4 }}>
                    <span style={{ fontWeight: 700, fontSize: 12 }}>{h.brand_name}</span>
                    {h.brand_rank && <span className="flk-pill">Rank #{h.brand_rank}</span>}
                    <span className="flk-pill">{h.active_days}d</span>
                    {h.duplicated_count > 1 && (
                      <span className="flk-pill flk-pill-cobalt">×{h.duplicated_count}</span>
                    )}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>“{h.hook}”</div>
                </div>
                <div className="flk-row">
                  <button
                    type="button"
                    className="flk-btn flk-btn-sm"
                    onClick={() => void copyHook(h.ad_id, h.hook)}
                  >
                    {copiedId === h.ad_id ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    Kopier
                  </button>
                  <button
                    type="button"
                    className="flk-btn flk-btn-sm flk-btn-primary"
                    onClick={() => void ctx.callTool("get_ad_details", { ad_id: h.ad_id })}
                  >
                    Inspect Ad
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "lps" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {dedicatedLandingPages.map((lp) => (
            <div key={lp.url} className="flk-card flk-between" style={{ flexWrap: "wrap", gap: 8 }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div className="flk-row" style={{ gap: 6, marginBottom: 3 }}>
                  <span className="flk-pill flk-pill-cobalt">{lp.funnel_type}</span>
                  <span style={{ fontWeight: 700, fontSize: 12.5 }}>{lp.brands.join(", ")}</span>
                  <span className="flk-pill">
                    {lp.ads_count} ads ({lp.total_variants} varianter)
                  </span>
                </div>
                <div className="flk-muted flk-truncate" style={{ fontSize: 11.5, maxWidth: 460 }}>
                  {cleanHost(lp.url)}
                  {lp.path}
                </div>
              </div>
              <div className="flk-row">
                <button
                  type="button"
                  className="flk-btn flk-btn-sm flk-btn-primary"
                  onClick={() => void ctx.callTool("audit_landing_page", { url: lp.url })}
                >
                  <IconGlobe size={12} />
                  Live Audit
                </button>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm"
                  onClick={() => ctx.openLink(lp.url)}
                >
                  <IconExternal size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "sitemap" && discoveredSitemapFunnels && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {discoveredSitemapFunnels.map((lp) => (
            <div key={lp.url} className="flk-card flk-between" style={{ flexWrap: "wrap", gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div className="flk-row" style={{ gap: 6 }}>
                  <span className="flk-pill flk-pill-cobalt">{lp.kind}</span>
                  <span style={{ fontWeight: 700, fontSize: 12.5 }}>{lp.title || lp.path}</span>
                </div>
                <div className="flk-muted flk-truncate" style={{ fontSize: 11.5, maxWidth: 460 }}>
                  {lp.url}
                </div>
              </div>
              <div className="flk-row">
                <button
                  type="button"
                  className="flk-btn flk-btn-sm flk-btn-primary"
                  onClick={() => void ctx.callTool("audit_landing_page", { url: lp.url })}
                >
                  <IconGlobe size={12} />
                  Live Audit
                </button>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm"
                  onClick={() => ctx.openLink(lp.url)}
                >
                  <IconExternal size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
