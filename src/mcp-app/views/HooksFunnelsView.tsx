import React, { useState } from "react";
import {
  cleanHost,
  fmtShortDate,
  inferHookCategory,
  type AppActionsContext,
} from "../types";
import { IconCheck, IconCopy, IconExternal, IconFlakeMark } from "../icons";
import { BrandAvatar } from "./AdsView";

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

  const headerTitle = scope.brand_name
    ? `${scope.brand_name} top hooks`
    : scope.market && scope.market !== "ALL"
      ? `${scope.market} top hooks`
      : "Top hooks";

  const headerCount =
    spokenHooks.length > 0
      ? `${spokenHooks.length} ${spokenHooks.length === 1 ? "result" : "results"}`
      : `${lps.length + sitemapFunnels.length} landing pages`;

  return (
    <div className="flk-stack" style={{ gap: 12 }}>
      <div className="flk-context-head">
        <IconFlakeMark size={13} />
        <span className="flk-context-title">{headerTitle}</span>
        <span className="flk-context-sep">•</span>
        <span className="flk-context-meta">{headerCount}</span>
      </div>

      {/* Screenshot 1 — Konvert 2-Column Hook Cards */}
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
                className="flk-hook-card"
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
                      name={h.brand_name}
                      logoUrl={h.brand_logo_url}
                      round
                    />
                    <span className="flk-hook-brand-name">{h.brand_name}</span>
                  </div>
                  {dateLabel && <span className="flk-hook-date">{dateLabel}</span>}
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

      {/* Compact Dedicated Landing Pages (max 6 rows, hairline list, zero tabs) */}
      {lps.length > 0 && (
        <div className="flk-stack" style={{ gap: 5 }}>
          <span className="flk-section-label">Landing Pages</span>
          <div className="flk-list">
            {lps.map((lp) => (
              <div key={lp.url} className="flk-list-row">
                <div className="flk-row" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                  <span className="flk-pill">{lp.funnel_type}</span>
                  <span
                    className="flk-truncate"
                    style={{ fontWeight: 500, fontSize: 12 }}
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
        </div>
      )}

      {/* Compact Sitemap Funnels (only when no dedicated LPs, max 6 rows) */}
      {lps.length === 0 && sitemapFunnels.length > 0 && (
        <div className="flk-stack" style={{ gap: 5 }}>
          <span className="flk-section-label">Funnels</span>
          <div className="flk-list">
            {sitemapFunnels.map((lp) => (
              <div key={lp.url} className="flk-list-row">
                <div className="flk-row" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                  <span className="flk-pill">{lp.kind}</span>
                  <span
                    className="flk-truncate"
                    style={{ fontWeight: 500, fontSize: 12 }}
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
        </div>
      )}
    </div>
  );
}
