import React, { useState } from "react";
import type { AppActionsContext, FlakeViewPayload } from "../types";
import {
  IconCheck,
  IconCopy,
  IconExternal,
  IconFolder,
  IconGlobe,
  IconMic,
  IconPlus,
} from "../icons";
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
      // ignore
    }
  };

  if (payload.view === "error") {
    return (
      <div className="flk-card" style={{ borderColor: "#ef4444" }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: "#ef4444" }}>
          Kunne ikke udføre handling{payload.tool ? ` (${payload.tool})` : ""}
        </div>
        <div style={{ fontSize: 12.5, marginTop: 6 }}>{payload.error}</div>
      </div>
    );
  }

  if (payload.view === "folder_action") {
    return (
      <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="flk-between">
          <div className="flk-row">
            <IconCheck size={15} />
            <span style={{ fontWeight: 700, fontSize: 14 }}>
              {payload.action === "created"
                ? `Mappe "${payload.folder?.name}" oprettet`
                : payload.action === "updated"
                  ? `Mappe "${payload.folder?.name}" opdateret`
                  : "Mappe slettet"}
            </span>
          </div>
          <span className="flk-pill">{payload.action}</span>
        </div>

        {payload.folder && (
          <div className="flk-card-sub flk-row" style={{ gap: 10 }}>
            <span
              style={{
                width: 12,
                height: 12,
                borderRadius: 999,
                backgroundColor: payload.folder.accent_color || "#0027eb",
              }}
            />
            <div>
              <div style={{ fontWeight: 700 }}>{payload.folder.name}</div>
              <div className="flk-muted" style={{ fontSize: 11.5 }}>
                {payload.folder.description}
              </div>
            </div>
          </div>
        )}

        <div className="flk-row">
          {payload.folder && payload.action !== "deleted" && (
            <button
              type="button"
              className="flk-btn flk-btn-primary"
              onClick={() =>
                void ctx.callTool("get_folder_ads", { folder_id: payload.folder!.id })
              }
            >
              <IconFolder size={13} />
              Åbn mappe
            </button>
          )}
          <button
            type="button"
            className="flk-btn"
            onClick={() => void ctx.callTool("list_folders", {})}
          >
            Se alle mapper
          </button>
        </div>
      </div>
    );
  }

  if (payload.view === "save_ad_action") {
    return (
      <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="flk-between">
          <div className="flk-row">
            <IconCheck size={15} />
            <span style={{ fontWeight: 700, fontSize: 14 }}>
              {payload.action === "add"
                ? `Annonce gemt i "${payload.folder.name}"`
                : `Annonce fjernet fra "${payload.folder.name}"`}
            </span>
          </div>
          <button
            type="button"
            className="flk-btn flk-btn-sm flk-btn-primary"
            onClick={() =>
              void ctx.callTool("get_folder_ads", { folder_id: payload.folder.id })
            }
          >
            Åbn mappe
          </button>
        </div>
        {payload.ad && (
          <div style={{ maxWidth: 290 }}>
            <AdCardItem ad={payload.ad} folders={payload.folders} ctx={ctx} />
          </div>
        )}
      </div>
    );
  }

  if (payload.view === "notes_action") {
    return (
      <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="flk-between">
          <div className="flk-row">
            <IconCheck size={15} />
            <span style={{ fontWeight: 700, fontSize: 14 }}>Noter &amp; tags opdateret</span>
          </div>
          <button
            type="button"
            className="flk-btn flk-btn-sm flk-btn-primary"
            onClick={() => void ctx.callTool("get_ad_details", { ad_id: payload.ad_id })}
          >
            Inspect Ad
          </button>
        </div>

        <div className="flk-card-sub">
          <div className="flk-kpi-label">Gemt note</div>
          <div style={{ marginTop: 3, whiteSpace: "pre-wrap" }}>
            {payload.user_notes || <span className="flk-muted">(Tom)</span>}
          </div>
          {payload.tags.length > 0 && (
            <div className="flk-row" style={{ flexWrap: "wrap", marginTop: 8 }}>
              {payload.tags.map((t) => (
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
      <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="flk-between" style={{ flexWrap: "wrap" }}>
          <div className="flk-row">
            <IconGlobe size={15} />
            <span style={{ fontWeight: 700, fontSize: 14 }}>Live Landing Page Audit</span>
          </div>
          <div className="flk-row">
            <span className="flk-pill flk-pill-cobalt">{a.funnelType}</span>
            <span className="flk-pill">HTTP {a.httpStatus}</span>
            <span className="flk-pill">{a.responseMs} ms</span>
          </div>
        </div>

        <div className="flk-card-sub">
          {a.title && <div style={{ fontWeight: 700, fontSize: 13.5 }}>{a.title}</div>}
          {a.h1 && <div style={{ fontWeight: 600, fontSize: 12.5, marginTop: 3 }}>H1: {a.h1}</div>}
          {a.description && (
            <div className="flk-muted" style={{ fontSize: 12, marginTop: 4 }}>
              {a.description}
            </div>
          )}
          {a.price && (
            <div style={{ fontWeight: 700, marginTop: 6 }}>
              Pris detekteret: {a.price} {a.currency || ""}
            </div>
          )}
        </div>

        {a.conversionSignals.length > 0 && (
          <div>
            <div className="flk-kpi-label" style={{ marginBottom: 6 }}>
              Konverterings-signaler fundet på siden
            </div>
            <div className="flk-row" style={{ flexWrap: "wrap" }}>
              {a.conversionSignals.map((sig) => (
                <span key={sig} className="flk-pill flk-pill-cobalt">
                  ✓ {sig}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="flk-between">
          <span className="flk-muted flk-truncate" style={{ fontSize: 11.5, maxWidth: 400 }}>
            {a.finalUrl}
          </span>
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            onClick={() => ctx.openLink(a.finalUrl)}
          >
            <IconExternal size={12} />
            Åbn URL
          </button>
        </div>
      </div>
    );
  }

  if (payload.view === "transcript") {
    return (
      <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="flk-between" style={{ flexWrap: "wrap" }}>
          <div className="flk-row">
            <IconMic size={15} />
            <span style={{ fontWeight: 700, fontSize: 14 }}>Video Transskription</span>
          </div>
          <div className="flk-row">
            <span className="flk-pill">{payload.provider}</span>
            {payload.durationSec && <span className="flk-pill">{payload.durationSec}s</span>}
            {payload.cached && <span className="flk-pill">Cached</span>}
          </div>
        </div>

        {payload.hook && (
          <div className="flk-card-sub">
            <div className="flk-kpi-label">0–3s Spoken Hook</div>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginTop: 2 }}>
              “{payload.hook}”
            </div>
          </div>
        )}

        <div
          className="flk-card-sub"
          style={{ fontSize: 12.5, lineHeight: 1.55, whiteSpace: "pre-wrap" }}
        >
          {payload.transcript}
        </div>

        <div className="flk-row">
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            onClick={() => void copy(payload.transcript)}
          >
            {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            Kopier transcript
          </button>
          {payload.ad_id && (
            <button
              type="button"
              className="flk-btn flk-btn-sm flk-btn-primary"
              onClick={() => void ctx.callTool("get_ad_details", { ad_id: payload.ad_id! })}
            >
              Inspect Ad
            </button>
          )}
        </div>
      </div>
    );
  }

  if (payload.view === "scout_result") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="flk-card">
          <div className="flk-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <div className="flk-row" style={{ gap: 10 }}>
              <BrandAvatar
                name={payload.brand.name}
                logoUrl={payload.brand.logo_url}
                initials={payload.brand.avatar_initials}
                color={payload.brand.avatar_color}
              />
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  Scoutet: {payload.brand.name}
                </div>
                <div className="flk-muted" style={{ fontSize: 12 }}>
                  {payload.brand.website_url} · {payload.brand.market} ·{" "}
                  {payload.saved_to_catalog ? "Gemt i Supabase" : "Kun preview (ikke gemt)"}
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
                <IconPlus size={13} />
                Gem brand &amp; ads i Flake
              </button>
            ) : (
              <button
                type="button"
                className="flk-btn flk-btn-primary"
                onClick={() =>
                  void ctx.callTool("get_shop_intelligence", { brand: payload.brand.id })
                }
              >
                Åbn Shop Dossier →
              </button>
            )}
          </div>

          <div className="flk-kpi-grid" style={{ marginTop: 10 }}>
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Aktive Meta Ads</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {payload.discovered.activeAdsCount}
              </div>
            </div>
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Produkter</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {payload.discovered.productsFound}
              </div>
            </div>
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Pixels &amp; Apps</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {payload.discovered.pixelsFound} px · {payload.discovered.shopifyAppsFound} apps
              </div>
            </div>
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Est. Omsætning</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {payload.brand.formatted_monthly_revenue}
              </div>
            </div>
          </div>
        </div>

        {payload.sample_ads.length > 0 && (
          <div className="flk-ads-grid">
            {payload.sample_ads.map((ad) => (
              <AdCardItem key={ad.id} ad={ad} folders={[]} ctx={ctx} />
            ))}
          </div>
        )}
      </div>
    );
  }

  // import_result
  return (
    <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="flk-between">
        <div className="flk-row">
          <IconCheck size={15} />
          <span style={{ fontWeight: 700, fontSize: 14 }}>
            Importeret {payload.ads.length} kreativ(er) fra link
          </span>
        </div>
        {payload.folder && (
          <button
            type="button"
            className="flk-btn flk-btn-sm flk-btn-primary"
            onClick={() =>
              void ctx.callTool("get_folder_ads", { folder_id: payload.folder!.id })
            }
          >
            Åbn “{payload.folder.name}”
          </button>
        )}
      </div>

      <div className="flk-ads-grid">
        {payload.ads.map((ad) => (
          <AdCardItem key={ad.id} ad={ad} folders={[]} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}
