import React, { useState } from "react";
import {
  cleanHost,
  fmtShortDate,
  inferHookCategory,
  type AppActionsContext,
} from "../types";
import { IconCheck, IconCopy, IconExternal } from "../icons";
import { BrandAvatar } from "./AdsView";

export function HooksFunnelsView({
  spokenHooks,
  dedicatedLandingPages,
  discoveredSitemapFunnels,
  ctx,
}: {
  scope?: { brand_id?: string; brand_name?: string; market?: string };
  totalAdsScanned: number;
  spokenHooks: Array<{
    ad_id: string;
    brand_name: string;
    brand_logo_url?: string | null;
    hook: string;
    hook_category?: string | null;
    started_label?: string | null;
    started_running_at?: string | null;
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

  const lps = dedicatedLandingPages.slice(0, 6);
  const sitemapFunnels = (discoveredSitemapFunnels || []).slice(0, 6);
  const hasAny =
    spokenHooks.length > 0 || lps.length > 0 || sitemapFunnels.length > 0;

  if (!hasAny) {
    return (
      <div className="flk-caption" style={{ padding: "8px 2px" }}>
        Ingen hooks eller funnels fundet.
      </div>
    );
  }

  return (
    <div className="flk-stack" style={{ gap: 12 }}>
      {/* Unified Flake Hook Cards */}
      {spokenHooks.length > 0 && (
        <div className="flk-hooks-grid">
          {spokenHooks.map((h) => {
            const dateLabel = fmtShortDate(
              h.started_label,
              h.started_running_at,
              h.active_days
            );
            const categoryLabel = inferHookCategory(h.hook_category, h.hook);
            return (
              <div
                key={h.ad_id}
                className="flk-card flk-card-interactive flk-hook-card"
                role="button"
                tabIndex={0}
                onClick={() =>
                  void ctx.callTool("get_ad_details", { ad_id: h.ad_id })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void ctx.callTool("get_ad_details", { ad_id: h.ad_id });
                  }
                }}
              >
                <div className="flk-hook-top">
                  <div className="flk-hook-brand">
                    <BrandAvatar
                      size="sm"
                      round
                      name={h.brand_name}
                      logoUrl={h.brand_logo_url}
                    />
                    <span className="flk-hook-brand-name">{h.brand_name}</span>
                  </div>
                  {dateLabel && (
                    <span className="flk-hook-date">{dateLabel}</span>
                  )}
                </div>

                <div className="flk-hook-quote">“{h.hook}”</div>

                <div className="flk-hook-foot">
                  <span className="flk-hook-cat">{categoryLabel}</span>
                  <button
                    type="button"
                    className="flk-icon-btn"
                    title="Kopier hook"
                    aria-label="Kopier hook"
                    onClick={(e) => void copyHook(h.ad_id, h.hook, e)}
                  >
                    {copiedId === h.ad_id ? (
                      <IconCheck size={11} />
                    ) : (
                      <IconCopy size={11} />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Elevated Card Container for Dedicated Landing Pages */}
      {lps.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <span className="flk-section-label">Landing Pages</span>
          <section className="flk-card flk-list-card">
            <div className="flk-list">
              {lps.map((lp) => (
                <div key={lp.url} className="flk-list-row">
                  <div className="flk-row" style={{ gap: 7, minWidth: 0, flex: 1 }}>
                    <span className="flk-pill flk-pill-accent">
                      {lp.funnel_type}
                    </span>
                    <span
                      className="flk-truncate"
                      style={{ fontWeight: 550, fontSize: 12 }}
                    >
                      {lp.path || cleanHost(lp.url)}
                    </span>
                  </div>
                  <div className="flk-row" style={{ gap: 6, flexShrink: 0 }}>
                    <span className="flk-muted" style={{ fontSize: 11 }}>
                      {lp.ads_count} ads
                    </span>
                    <button
                      type="button"
                      className="flk-icon-btn"
                      title="Åbn landing page"
                      aria-label="Åbn landing page"
                      onClick={() => ctx.openLink(lp.url)}
                    >
                      <IconExternal size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Elevated Card Container for Sitemap Funnels (when no dedicated LPs) */}
      {lps.length === 0 && sitemapFunnels.length > 0 && (
        <div className="flk-stack" style={{ gap: 6 }}>
          <span className="flk-section-label">Funnels</span>
          <section className="flk-card flk-list-card">
            <div className="flk-list">
              {sitemapFunnels.map((lp) => (
                <div key={lp.url} className="flk-list-row">
                  <div className="flk-row" style={{ gap: 7, minWidth: 0, flex: 1 }}>
                    <span className="flk-pill flk-pill-accent">{lp.kind}</span>
                    <span
                      className="flk-truncate"
                      style={{ fontWeight: 550, fontSize: 12 }}
                    >
                      {lp.path || lp.title || cleanHost(lp.url)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="flk-icon-btn"
                    title="Åbn URL"
                    aria-label="Åbn URL"
                    onClick={() => ctx.openLink(lp.url)}
                  >
                    <IconExternal size={11} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
