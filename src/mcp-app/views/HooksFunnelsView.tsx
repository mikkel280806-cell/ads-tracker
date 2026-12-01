import React, { useState } from "react";
import { cleanHost, type AppActionsContext } from "../types";
import { IconCheck, IconCopy, IconExternal } from "../icons";

export function HooksFunnelsView({
  scope,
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
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyHook = async (id: string, text: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((p) => (p === id ? null : p)), 1500);
    } catch {
      ctx.toast("Kunne ikke kopiere");
    }
  };

  const sitemapFunnels = discoveredSitemapFunnels || [];
  const hasAny =
    spokenHooks.length > 0 ||
    dedicatedLandingPages.length > 0 ||
    sitemapFunnels.length > 0;

  if (!hasAny) {
    return (
      <div className="flk-caption" style={{ padding: "12px 2px" }}>
        Ingen hooks eller funnels fundet.
      </div>
    );
  }

  return (
    <div className="flk-stack" style={{ gap: 16 }}>
      {scope.brand_name && (
        <div className="flk-caption">
          {scope.brand_name} · {spokenHooks.length} hooks ·{" "}
          {dedicatedLandingPages.length + sitemapFunnels.length} landing pages
        </div>
      )}

      {/* 0–3s Spoken Hooks */}
      {spokenHooks.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <span className="flk-section-label">
            0–3s Hooks ({spokenHooks.length})
          </span>
          <div className="flk-list">
            {spokenHooks.map((h) => (
              <div
                key={h.ad_id}
                className="flk-list-row flk-list-row-clickable"
                onClick={() =>
                  void ctx.callTool("get_ad_details", { ad_id: h.ad_id })
                }
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 500, fontSize: 12.5 }}>
                    “{h.hook}”
                  </div>
                  <div className="flk-muted" style={{ fontSize: 11, marginTop: 2 }}>
                    {h.brand_name} · {h.active_days}d
                    {h.duplicated_count > 1 ? ` · ${h.duplicated_count}x` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="flk-icon-btn"
                  title="Kopier hook"
                  onClick={(e) => void copyHook(h.ad_id, h.hook, e)}
                >
                  {copiedId === h.ad_id ? (
                    <IconCheck size={12} />
                  ) : (
                    <IconCopy size={12} />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dedicated Landing Pages */}
      {dedicatedLandingPages.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <span className="flk-section-label">
            Landing Pages ({dedicatedLandingPages.length})
          </span>
          <div className="flk-list">
            {dedicatedLandingPages.map((lp) => (
              <div key={lp.url} className="flk-list-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="flk-row" style={{ gap: 6 }}>
                    <span className="flk-pill">{lp.funnel_type}</span>
                    <span
                      className="flk-truncate"
                      style={{ fontWeight: 500, fontSize: 12 }}
                    >
                      {cleanHost(lp.url)}
                      {lp.path}
                    </span>
                  </div>
                  <div className="flk-muted" style={{ fontSize: 11, marginTop: 2 }}>
                    {lp.brands.join(", ")} · {lp.ads_count} ads
                    {lp.total_variants > lp.ads_count
                      ? ` (${lp.total_variants} varianter)`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="flk-icon-btn"
                  title="Åbn landing page"
                  onClick={() => ctx.openLink(lp.url)}
                >
                  <IconExternal size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sitemap Funnels */}
      {sitemapFunnels.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <span className="flk-section-label">
            Funnels ({sitemapFunnels.length})
          </span>
          <div className="flk-list">
            {sitemapFunnels.map((lp) => (
              <div key={lp.url} className="flk-list-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="flk-row" style={{ gap: 6 }}>
                    <span className="flk-pill">{lp.kind}</span>
                    <span
                      className="flk-truncate"
                      style={{ fontWeight: 500, fontSize: 12 }}
                    >
                      {lp.title || lp.path}
                    </span>
                  </div>
                  <div
                    className="flk-muted flk-truncate"
                    style={{ fontSize: 11, marginTop: 2 }}
                  >
                    {cleanHost(lp.url)}
                    {lp.path}
                  </div>
                </div>
                <button
                  type="button"
                  className="flk-icon-btn"
                  title="Åbn URL"
                  onClick={() => ctx.openLink(lp.url)}
                >
                  <IconExternal size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
