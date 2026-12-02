import React, { useState } from "react";
import { cleanHost, type AppActionsContext, type FlakeViewPayload } from "../types";
import { IconCheck, IconCopy, IconExternal, IconPlus } from "../icons";
import { AdCardItem, BrandAvatar } from "./AdsView";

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
      <div className="flk-notice flk-notice-error">{payload.error}</div>
    );
  }

  if (payload.view === "folder_action") {
    const label =
      payload.action === "created"
        ? `Mappe “${payload.folder?.name}” oprettet`
        : payload.action === "updated"
          ? `Mappe “${payload.folder?.name}” opdateret`
          : "Mappe slettet";

    return (
      <div className="flk-notice flk-between flk-wrap">
        <div className="flk-row" style={{ gap: 6 }}>
          <IconCheck size={12} />
          <span style={{ fontWeight: 500 }}>{label}</span>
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
    return (
      <div className="flk-stack">
        <div className="flk-notice flk-between flk-wrap">
          <div className="flk-row" style={{ gap: 6 }}>
            <IconCheck size={12} />
            <span style={{ fontWeight: 500 }}>
              {payload.action === "add"
                ? `Gemt i “${payload.folder.name}”`
                : `Fjernet fra “${payload.folder.name}”`}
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
          <div style={{ maxWidth: 175 }}>
            <AdCardItem ad={payload.ad} rank={1} ctx={ctx} />
          </div>
        )}
      </div>
    );
  }

  if (payload.view === "notes_action") {
    return (
      <div className="flk-stack" style={{ gap: 6 }}>
        <div className="flk-notice flk-between">
          <div className="flk-row" style={{ gap: 6 }}>
            <IconCheck size={12} />
            <span style={{ fontWeight: 500 }}>Noter opdateret</span>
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
          <div style={{ fontSize: 11.5, whiteSpace: "pre-wrap" }}>
            {payload.user_notes}
          </div>
        )}
        {payload.tags.length > 0 && (
          <div className="flk-row flk-wrap" style={{ gap: 4 }}>
            {payload.tags.map((t) => (
              <span key={t} className="flk-pill">
                #{t}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (payload.view === "lp_audit") {
    const a = payload.audit;
    return (
      <div className="flk-stack" style={{ gap: 8 }}>
        <div className="flk-between flk-wrap">
          <div className="flk-row flk-wrap" style={{ gap: 6 }}>
            <span className="flk-pill flk-pill-accent">{a.funnelType}</span>
            <span className="flk-muted" style={{ fontSize: 11 }}>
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

        <div className="flk-stack" style={{ gap: 3 }}>
          {a.title && (
            <div style={{ fontWeight: 600, fontSize: 13 }}>{a.title}</div>
          )}
          {a.h1 && a.h1 !== a.title && (
            <div style={{ fontWeight: 500, fontSize: 12 }}>{a.h1}</div>
          )}
          {a.description && (
            <div className="flk-muted flk-clamp-2" style={{ fontSize: 11.5 }}>
              {a.description}
            </div>
          )}
          {a.price && (
            <div style={{ fontWeight: 600, fontSize: 12 }}>
              {a.price} {a.currency || ""}
            </div>
          )}
        </div>

        {a.conversionSignals.length > 0 && (
          <div className="flk-row flk-wrap" style={{ gap: 4 }}>
            {a.conversionSignals.slice(0, 8).map((sig) => (
              <span key={sig} className="flk-pill">
                {sig}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (payload.view === "transcript") {
    return (
      <div className="flk-stack" style={{ gap: 8 }}>
        {payload.hook && (
          <div className="flk-stack" style={{ gap: 3 }}>
            <span className="flk-section-label">0–3s Hook</span>
            <div className="flk-quote">“{payload.hook}”</div>
          </div>
        )}

        <div className="flk-stack" style={{ gap: 3 }}>
          <div className="flk-between">
            <span className="flk-section-label">
              Transskription
              {payload.durationSec ? ` · ${payload.durationSec}s` : ""}
            </span>
            <div className="flk-row" style={{ gap: 6 }}>
              <button
                type="button"
                className="flk-icon-btn"
                title="Kopier transskription"
                onClick={() => void copy(payload.transcript)}
              >
                {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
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
          <div
            style={{
              fontSize: 12,
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              color: "var(--flk-text-sub)",
            }}
          >
            {payload.transcript}
          </div>
        </div>
      </div>
    );
  }

  if (payload.view === "scout_result") {
    return (
      <div className="flk-stack" style={{ gap: 11 }}>
        <div className="flk-between flk-wrap">
          <div className="flk-row" style={{ gap: 8, minWidth: 0 }}>
            <BrandAvatar
              name={payload.brand.name}
              logoUrl={payload.brand.logo_url}
              initials={payload.brand.avatar_initials}
              color={payload.brand.avatar_color}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                {payload.brand.name}
              </div>
              <div className="flk-muted" style={{ fontSize: 11 }}>
                {cleanHost(payload.brand.website_url)} · {payload.brand.market}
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

        <div className="flk-kpi-strip">
          <div className="flk-kpi-item">
            <span className="flk-kpi-label">Active Ads</span>
            <span className="flk-kpi-val">
              {payload.discovered.activeAdsCount}
            </span>
          </div>
          <div className="flk-kpi-item">
            <span className="flk-kpi-label">Est. Rev/md</span>
            <span className="flk-kpi-val">
              {payload.brand.formatted_monthly_revenue.replace(/\/md$/i, "")}
            </span>
          </div>
          <div className="flk-kpi-item">
            <span className="flk-kpi-label">Produkter</span>
            <span className="flk-kpi-val">
              {payload.discovered.productsFound}
            </span>
          </div>
          <div className="flk-kpi-item">
            <span className="flk-kpi-label">Tech</span>
            <span className="flk-kpi-val">
              {payload.discovered.pixelsFound} px ·{" "}
              {payload.discovered.shopifyAppsFound} apps
            </span>
          </div>
        </div>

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
      <div className="flk-between flk-wrap">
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
            Åbn “{payload.folder.name}” →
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
