import React, { useState } from "react";
import {
  cleanHost,
  formatReadableScript,
  isUserVisibleTag,
  type AppActionsContext,
  type FlakeViewPayload,
} from "../types";
import { IconCheck, IconCopy, IconExternal, IconPlus } from "../icons";
import { AdCardItem, BrandAvatar } from "./AdsView";
import { AreaSparkline, resolveSparklineTone } from "./Sparkline";

export function ActionResultViews({
  payload,
  ctx,
}: {
  payload: Extract<
    FlakeViewPayload,
    | { view: "folder_action" }
    | { view: "save_ad_action" }
    | { view: "notes_action" }
    | { view: "lp_audit" }
    | { view: "transcript" }
    | { view: "scout_result" }
    | { view: "import_result" }
    | { view: "error" }
  >;
  ctx: AppActionsContext;
}) {
  const [copied, setCopied] = useState(false);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      ctx.toast("Kunne ikke kopiere");
    }
  };

  if (payload.view === "error") {
    return (
      <div className="flk-card flk-card-pad-sm flk-notice-error">
        {payload.error}
      </div>
    );
  }

  if (payload.view === "folder_action") {
    const folderLabel = payload.folder?.path || payload.folder?.name || "";
    const label =
      payload.action === "created"
        ? `Mappe “${folderLabel}” oprettet`
        : payload.action === "moved"
          ? `Mappe “${folderLabel}” flyttet`
          : payload.action === "updated"
            ? `Mappe “${folderLabel}” opdateret`
            : "Mappe slettet";

    return (
      <div className="flk-card flk-card-pad-sm flk-between flk-wrap">
        <div className="flk-row" style={{ gap: 8 }}>
          <span className="flk-check-badge">
            <IconCheck size={11} />
          </span>
          <span style={{ fontWeight: 550 }}>{label}</span>
        </div>
        {payload.folder && payload.action !== "deleted" && (
          <button
            type="button"
            className="flk-link-btn"
            onClick={() =>
              void ctx.callTool("get_folder_ads", {
                folder_id: payload.folder!.id,
              })
            }
          >
            Åbn mappe →
          </button>
        )}
      </div>
    );
  }

  if (payload.view === "save_ad_action") {
    const folderLabel = payload.folder.path || payload.folder.name;
    return (
      <div className="flk-stack">
        <div className="flk-card flk-card-pad-sm flk-between flk-wrap">
          <div className="flk-row" style={{ gap: 8 }}>
            <span className="flk-check-badge">
              <IconCheck size={11} />
            </span>
            <span style={{ fontWeight: 550 }}>
              {payload.action === "add"
                ? `Gemt i “${folderLabel}”`
                : `Fjernet fra “${folderLabel}”`}
            </span>
          </div>
          <button
            type="button"
            className="flk-link-btn"
            onClick={() =>
              void ctx.callTool("get_folder_ads", {
                folder_id: payload.folder.id,
              })
            }
          >
            Åbn mappe →
          </button>
        </div>
        {payload.ad && (
          <div style={{ maxWidth: 195 }}>
            <AdCardItem ad={payload.ad} rank={1} ctx={ctx} />
          </div>
        )}
      </div>
    );
  }

  if (payload.view === "notes_action") {
    const visibleTags = (payload.tags || []).filter(isUserVisibleTag);
    return (
      <div className="flk-card flk-card-pad-sm">
        <div className="flk-stack" style={{ gap: 8 }}>
          <div className="flk-between">
            <div className="flk-row" style={{ gap: 8 }}>
              <span className="flk-check-badge">
                <IconCheck size={11} />
              </span>
              <span style={{ fontWeight: 550 }}>Noter opdateret</span>
            </div>
            <button
              type="button"
              className="flk-link-btn"
              onClick={() =>
                void ctx.callTool("get_ad_details", { ad_id: payload.ad_id })
              }
            >
              Åbn annonce →
            </button>
          </div>
          {payload.user_notes && (
            <div className="flk-script-text">{payload.user_notes}</div>
          )}
          {visibleTags.length > 0 && (
            <div className="flk-row flk-wrap" style={{ gap: 4 }}>
              {visibleTags.map((t) => (
                <span key={t} className="flk-pill">
                  #{t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (payload.view === "lp_audit") {
    const a = payload.audit;
    return (
      <section className="flk-card flk-card-pad">
        <div className="flk-stack" style={{ gap: 9 }}>
          <div className="flk-between flk-wrap">
            <div className="flk-row flk-wrap" style={{ gap: 6 }}>
              <span className="flk-pill flk-pill-accent">{a.funnelType}</span>
              <span className="flk-pill">
                HTTP {a.httpStatus} · {a.responseMs} ms
              </span>
            </div>
            <button
              type="button"
              className="flk-link-btn"
              style={{ fontSize: 11 }}
              onClick={() => ctx.openLink(a.finalUrl)}
            >
              <span>{cleanHost(a.finalUrl)}</span>
              <IconExternal size={10} />
            </button>
          </div>

          <div className="flk-stack" style={{ gap: 4 }}>
            {a.title && (
              <div
                style={{
                  fontWeight: 650,
                  fontSize: 13.5,
                  color: "var(--flk-text)",
                }}
              >
                {a.title}
              </div>
            )}
            {a.h1 && a.h1 !== a.title && (
              <div style={{ fontWeight: 550, fontSize: 12 }}>{a.h1}</div>
            )}
            {a.description && (
              <div className="flk-muted flk-clamp-2" style={{ fontSize: 11.5 }}>
                {a.description}
              </div>
            )}
            {a.price && (
              <div
                style={{
                  fontWeight: 700,
                  fontSize: 13,
                  color: "var(--flk-text)",
                }}
              >
                {a.price} {a.currency || ""}
              </div>
            )}
          </div>

          {a.conversionSignals.length > 0 && (
            <div className="flk-row flk-wrap" style={{ gap: 5 }}>
              {a.conversionSignals.slice(0, 6).map((sig) => (
                <span key={sig} className="flk-pill">
                  {sig}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>
    );
  }

  if (payload.view === "transcript") {
    const cleanText = payload.transcript.trim();
    const paragraphs = formatReadableScript(cleanText);
    const isLong = cleanText.length > 240 || paragraphs.length >= 3;

    return (
      <section className="flk-card flk-card-pad">
        <div className="flk-stack" style={{ gap: 11 }}>
          <div className="flk-between">
            <span className="flk-section-label">
              Script
              {payload.durationSec ? ` · ${payload.durationSec}s` : ""}
            </span>
            <div className="flk-row" style={{ gap: 10 }}>
              <button
                type="button"
                className="flk-icon-btn"
                title="Kopier script"
                aria-label="Kopier script"
                onClick={() => void copy(cleanText)}
              >
                {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
              </button>
              {payload.ad_id && (
                <button
                  type="button"
                  className="flk-link-btn"
                  style={{ fontSize: 11 }}
                  onClick={() =>
                    void ctx.callTool("get_ad_details", {
                      ad_id: payload.ad_id!,
                    })
                  }
                >
                  Åbn annonce →
                </button>
              )}
            </div>
          </div>

          {payload.hook && (
            <div className="flk-hook-box">
              <span className="flk-section-label">0–3s Hook</span>
              <div className="flk-hook-box-text">“{payload.hook}”</div>
            </div>
          )}

          <div>
            <div
              className={`flk-prose${
                !transcriptExpanded && isLong ? " flk-text-collapse" : ""
              }`}
            >
              {paragraphs.map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
            </div>
            {isLong && (
              <button
                type="button"
                className="flk-text-toggle"
                onClick={() => setTranscriptExpanded((e) => !e)}
              >
                {transcriptExpanded ? "Vis mindre" : "Vis hele"}
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (payload.view === "scout_result") {
    const tone = resolveSparklineTone({
      growthPct: payload.brand.traffic_growth_pct,
      velocity30d: payload.brand.velocity_30d,
      sparkline: payload.brand.sparkline,
    });

    return (
      <div className="flk-stack" style={{ gap: 12 }}>
        <section className="flk-card flk-shop-hero">
          <div className="flk-shop-hero-body">
            <div className="flk-between flk-wrap">
              <div className="flk-row" style={{ gap: 10, minWidth: 0 }}>
                <BrandAvatar
                  round
                  size="lg"
                  name={payload.brand.name}
                  logoUrl={payload.brand.logo_url}
                  websiteUrl={payload.brand.website_url}
                  initials={payload.brand.avatar_initials}
                  color={payload.brand.avatar_color}
                />
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: 15,
                      letterSpacing: "-0.02em",
                      color: "var(--flk-text)",
                    }}
                  >
                    {payload.brand.name}
                  </div>
                  <div className="flk-muted" style={{ fontSize: 11 }}>
                    {cleanHost(payload.brand.website_url)} ·{" "}
                    {payload.brand.market}
                  </div>
                </div>
              </div>

              {!payload.saved_to_catalog ? (
                <button
                  type="button"
                  className="flk-btn flk-btn-primary"
                  onClick={() =>
                    void ctx.callTool("scout_brand", {
                      query: payload.query,
                      fetch_ads: true,
                      save_to_catalog: true,
                    })
                  }
                >
                  <IconPlus size={11} />
                  <span>Gem i Flake</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="flk-link-btn"
                  onClick={() =>
                    void ctx.callTool("get_shop_intelligence", {
                      brand: payload.brand.id,
                    })
                  }
                >
                  Åbn shop →
                </button>
              )}
            </div>

            <div className="flk-shop-hero-kpis">
              <div className="flk-brand-kpi">
                <span className="flk-brand-kpi-label">Active Ads</span>
                <span className="flk-kpi-val">
                  {payload.discovered.activeAdsCount}
                </span>
              </div>
              <div className="flk-brand-kpi">
                <span className="flk-brand-kpi-label">Est. Rev/md</span>
                <span className="flk-kpi-val">
                  {payload.brand.formatted_monthly_revenue.replace(/\/md$/i, "")}
                </span>
              </div>
              <div className="flk-brand-kpi">
                <span className="flk-brand-kpi-label">Produkter</span>
                <span className="flk-kpi-val">
                  {payload.discovered.productsFound}
                </span>
              </div>
              <div className="flk-brand-kpi">
                <span className="flk-brand-kpi-label">Tech</span>
                <span className="flk-kpi-val" style={{ fontSize: 14 }}>
                  {payload.discovered.pixelsFound} px ·{" "}
                  {payload.discovered.shopifyAppsFound} apps
                </span>
              </div>
            </div>
          </div>

          <div className="flk-brand-chart-wrap">
            <AreaSparkline
              data={payload.brand.sparkline}
              tone={tone}
              height={38}
            />
          </div>
        </section>

        {payload.sample_ads.length > 0 && (
          <div className="flk-ads-grid">
            {payload.sample_ads.slice(0, 6).map((ad, idx) => (
              <AdCardItem key={ad.id} ad={ad} rank={idx + 1} ctx={ctx} />
            ))}
          </div>
        )}
      </div>
    );
  }

  // import_result
  return (
    <div className="flk-stack">
      <div className="flk-card flk-card-pad-sm flk-between flk-wrap">
        <span className="flk-caption">
          {payload.ads.length} importeret fra link
        </span>
        {payload.folder && (
          <button
            type="button"
            className="flk-link-btn"
            style={{ fontSize: 11 }}
            onClick={() =>
              void ctx.callTool("get_folder_ads", {
                folder_id: payload.folder!.id,
              })
            }
          >
            Åbn “{payload.folder.path || payload.folder.name}” →
          </button>
        )}
      </div>

      <div className="flk-ads-grid">
        {payload.ads.map((ad, idx) => (
          <AdCardItem key={ad.id} ad={ad} rank={idx + 1} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}
