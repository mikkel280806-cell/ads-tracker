import React, { useState } from "react";
import {
  cleanHost,
  fmtCompact,
  medalStyle,
  type AppActionsContext,
  type McpAdDetail,
} from "../types";
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconExternal,
  IconGlobe,
  IconMic,
  IconSparkles,
} from "../icons";

export function AdDetailView({
  ad,
  ctx,
}: {
  ad: McpAdDetail;
  ctx: AppActionsContext;
}) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [notes, setNotes] = useState(ad.user_notes || "");
  const [tagsDraft, setTagsDraft] = useState((ad.tags || []).join(", "));
  const [savedFolderIds, setSavedFolderIds] = useState<string[]>(
    ad.folders.map((f) => f.id)
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState(ad.transcript || "");
  const [hook03, setHook03] = useState(ad.hook_0_3s || "");

  const cards = Array.isArray(ad.carousel_cards) && ad.carousel_cards.length > 0
    ? ad.carousel_cards
    : null;
  const activeSlide = cards ? cards[slideIdx] || cards[0] : null;
  const medal = medalStyle(ad.ranking?.brandRank);

  const copyStr = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((p) => (p === key ? null : p)), 1500);
    } catch {
      ctx.toast("Kunne ikke kopiere");
    }
  };

  const toggleFolder = async (folderId: string, folderName: string) => {
    const already = savedFolderIds.includes(folderId);
    const action = already ? "remove" : "add";
    setSavedFolderIds((prev) =>
      already ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
    const res = await ctx.callTool(
      "save_ad_to_folder",
      { action, ad_id: ad.id, folder_id: folderId },
      { pushHistory: false, stayOnView: true }
    );
    if (res) {
      ctx.toast(
        action === "add"
          ? `Gemt i "${folderName}"`
          : `Fjernet fra "${folderName}"`
      );
    }
  };

  const saveNotes = async () => {
    const parsedTags = tagsDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await ctx.callTool(
      "update_ad_notes",
      { ad_id: ad.id, user_notes: notes, tags: parsedTags },
      { pushHistory: false, stayOnView: true }
    );
    if (res) ctx.toast("Noter & tags gemt");
  };

  const runTranscribe = async () => {
    setTranscribing(true);
    const res = await ctx.callTool(
      "transcribe_ad_video",
      { ad_id: ad.id },
      { pushHistory: false, stayOnView: true }
    );
    setTranscribing(false);
    if (res && res.view === "transcript") {
      setTranscript(res.transcript);
      if (res.hook) setHook03(res.hook);
      ctx.toast("Video transskriberet og gemt i Supabase");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Header */}
      <div className="flk-card flk-between" style={{ flexWrap: "wrap" }}>
        <div className="flk-row" style={{ gap: 8 }}>
          {medal && (
            <span className={`flk-medal flk-medal-${medal}`}>#{ad.ranking?.brandRank}</span>
          )}
          <div>
            <button
              type="button"
              onClick={() => void ctx.callTool("get_shop_intelligence", { brand: ad.brand_id })}
              style={{
                border: "none",
                background: "transparent",
                padding: 0,
                fontWeight: 700,
                fontSize: 15,
              }}
            >
              {ad.brand_name} →
            </button>
            <div className="flk-muted" style={{ fontSize: 11.5 }}>
              {ad.market} · {ad.media_type.toUpperCase()} · {ad.active_days} dage aktiv
              {ad.duplicated_count > 1 ? ` · ×${ad.duplicated_count} varianter` : ""}
            </div>
          </div>
        </div>

        <div className="flk-row" style={{ flexWrap: "wrap" }}>
          {ad.ranking && (
            <span className="flk-pill flk-pill-cobalt">
              Score {ad.ranking.winnerScore}/100 · {ad.ranking.tier}
            </span>
          )}
          {ctx.canMessage && ctx.sendMessage && (
            <button
              type="button"
              className="flk-btn flk-btn-sm flk-btn-primary"
              onClick={() =>
                void ctx.sendMessage!(
                  `Skriv 5 nye performance ad-variationer (0-3s hook, body, CTA) inspireret af ${ad.brand_name} ad "${ad.headline || ad.id}".${hook03 ? ` Eksisterende hook: "${hook03}".` : ""}`
                )
              }
            >
              <IconSparkles size={12} />
              Lav variationer i chatten
            </button>
          )}
        </div>
      </div>

      {/* 2-Column Inspector */}
      <div className="flk-inspector-grid">
        {/* LEFT: Media + Carousel + Links */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div
            style={{
              position: "relative",
              borderRadius: 14,
              overflow: "hidden",
              border: "1px solid var(--flk-border)",
              background: "#0b0e17",
            }}
          >
            {activeSlide ? (
              activeSlide.media_type === "video" && activeSlide.media_url ? (
                <video
                  src={activeSlide.media_url}
                  poster={activeSlide.thumbnail_url || undefined}
                  controls
                  playsInline
                  style={{ width: "100%", display: "block", maxHeight: 420 }}
                />
              ) : (
                <img
                  src={activeSlide.media_url || activeSlide.thumbnail_url}
                  alt={activeSlide.headline || ad.brand_name}
                  style={{ width: "100%", display: "block", maxHeight: 420, objectFit: "contain" }}
                />
              )
            ) : ad.media_type === "video" && ad.media_url ? (
              <video
                src={ad.media_url}
                poster={ad.thumbnail_url || undefined}
                controls
                playsInline
                style={{ width: "100%", display: "block", maxHeight: 420 }}
              />
            ) : (
              <img
                src={ad.media_url || ad.thumbnail_url}
                alt={ad.headline || ad.brand_name}
                style={{ width: "100%", display: "block", maxHeight: 420, objectFit: "contain" }}
              />
            )}

            {cards && cards.length > 1 && (
              <div
                className="flk-between"
                style={{
                  padding: "6px 10px",
                  background: "rgba(15,23,42,0.88)",
                  color: "#ffffff",
                  fontSize: 11.5,
                }}
              >
                <button
                  type="button"
                  className="flk-btn flk-btn-sm"
                  onClick={() => setSlideIdx((i) => (i - 1 + cards.length) % cards.length)}
                >
                  <IconChevronLeft size={13} />
                </button>
                <span>
                  Slide {slideIdx + 1} / {cards.length}
                </span>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm"
                  onClick={() => setSlideIdx((i) => (i + 1) % cards.length)}
                >
                  <IconChevronRight size={13} />
                </button>
              </div>
            )}
          </div>

          {/* Action Buttons under Media */}
          <div className="flk-row" style={{ flexWrap: "wrap" }}>
            {ad.landing_page_url && (
              <>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm flk-btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => void ctx.callTool("audit_landing_page", { url: ad.landing_page_url })}
                >
                  <IconGlobe size={12} />
                  Audit LP
                </button>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm"
                  onClick={() => ctx.openLink(ad.landing_page_url)}
                >
                  <IconExternal size={12} />
                  {cleanHost(ad.landing_page_url)}
                </button>
              </>
            )}
            {ad.source_url && (
              <button
                type="button"
                className="flk-btn flk-btn-sm"
                onClick={() => ctx.openLink(ad.source_url)}
              >
                <IconExternal size={12} />
                Meta Library
              </button>
            )}
          </div>
        </div>

        {/* RIGHT: Metrics, Copy, Transcript, Folders & Notes */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {/* Metrics Strip */}
          <div className="flk-kpi-grid">
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Brand Rank</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {ad.ranking ? `#${ad.ranking.brandRank} / ${ad.ranking.brandTotalAds}` : "—"}
              </div>
            </div>
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Reach / Imp.</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {fmtCompact(ad.ranking?.impressions)}
              </div>
            </div>
            <div className="flk-card-sub">
              <div className="flk-kpi-label">Est. Spend (DKK)</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {ad.spend_dkk?.formattedTotal || "—"}
              </div>
              {ad.spend_dkk?.formattedDaily && (
                <div className="flk-muted" style={{ fontSize: 10.5 }}>
                  {ad.spend_dkk.formattedDaily}/dag
                </div>
              )}
            </div>
          </div>

          {/* Creative Signals & Audience */}
          {(ad.creative_analysis || ad.audience) && (
            <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="flk-row" style={{ flexWrap: "wrap" }}>
                {ad.creative_analysis?.scalingTier && (
                  <span className="flk-pill flk-pill-cobalt">{ad.creative_analysis.scalingTier}</span>
                )}
                {ad.creative_analysis?.funnelType && (
                  <span className="flk-pill">{ad.creative_analysis.funnelType}</span>
                )}
                {ad.creative_analysis?.copyStyle && (
                  <span className="flk-pill">{ad.creative_analysis.copyStyle}</span>
                )}
                {ad.creative_analysis?.offers.map((o) => (
                  <span key={o} className="flk-pill">
                    {o}
                  </span>
                ))}
              </div>
              {ad.audience?.headline && (
                <div className="flk-muted" style={{ fontSize: 11.5 }}>
                  Målgruppe: <strong style={{ color: "var(--flk-text)" }}>{ad.audience.headline}</strong>
                </div>
              )}
            </div>
          )}

          {/* Spoken Hook + Video Transcript */}
          {(ad.media_type === "video" || transcript || hook03) && (
            <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="flk-between">
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>Video Transcript &amp; 0–3s Hook</span>
                <div className="flk-row">
                  {transcript && (
                    <button
                      type="button"
                      className="flk-btn flk-btn-sm"
                      onClick={() => void copyStr("tr", transcript)}
                    >
                      {copiedKey === "tr" ? <IconCheck size={12} /> : <IconCopy size={12} />}
                      Kopier
                    </button>
                  )}
                  {ad.media_type === "video" && (
                    <button
                      type="button"
                      className="flk-btn flk-btn-sm flk-btn-primary"
                      disabled={transcribing}
                      onClick={() => void runTranscribe()}
                    >
                      <IconMic size={12} />
                      {transcribing
                        ? "Transskriberer..."
                        : transcript
                          ? "Re-transskribér"
                          : "Transskribér video"}
                    </button>
                  )}
                </div>
              </div>

              {hook03 && (
                <div className="flk-card-sub">
                  <div className="flk-kpi-label">0–3s Spoken Hook</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>“{hook03}”</div>
                </div>
              )}

              {transcript ? (
                <div
                  style={{
                    fontSize: 12,
                    lineHeight: 1.55,
                    whiteSpace: "pre-wrap",
                    maxHeight: 160,
                    overflowY: "auto",
                  }}
                >
                  {transcript}
                </div>
              ) : (
                <div className="flk-muted" style={{ fontSize: 12 }}>
                  Ingen transskription endnu — klik &ldquo;Transskribér video&rdquo; for at udtrække tale og 0–3s hook.
                </div>
              )}
            </div>
          )}

          {/* Ad Copy */}
          <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="flk-between">
              <span style={{ fontWeight: 700, fontSize: 12.5 }}>Headline &amp; Primary Copy</span>
              <button
                type="button"
                className="flk-btn flk-btn-sm"
                onClick={() =>
                  void copyStr("copy", `${ad.headline}\n\n${ad.primary_text}`.trim())
                }
              >
                {copiedKey === "copy" ? <IconCheck size={12} /> : <IconCopy size={12} />}
                Kopier copy
              </button>
            </div>
            {ad.headline && <div style={{ fontWeight: 700, fontSize: 13 }}>{ad.headline}</div>}
            <div style={{ fontSize: 12, whiteSpace: "pre-wrap", maxHeight: 140, overflowY: "auto" }}>
              {ad.primary_text || <span className="flk-muted">Ingen brødtekst</span>}
            </div>
          </div>

          {/* Save to Folders */}
          {ad.all_folders && ad.all_folders.length > 0 && (
            <div className="flk-card">
              <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
                Gem i Swipe Mapper
              </div>
              <div className="flk-row" style={{ flexWrap: "wrap" }}>
                {ad.all_folders.map((f) => {
                  const active = savedFolderIds.includes(f.id);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      className={`flk-btn flk-btn-sm ${active ? "flk-btn-primary" : ""}`}
                      onClick={() => void toggleFolder(f.id, f.name)}
                    >
                      {active && <IconCheck size={12} />}
                      {f.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Notes & Tags */}
          <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontWeight: 700, fontSize: 12.5 }}>Creative Strategist Noter &amp; Tags</div>
            <textarea
              className="flk-textarea"
              rows={2}
              placeholder="Skriv noter om vinkel, hook eller hvorfor den virker..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <div className="flk-row">
              <input
                className="flk-input"
                style={{ flex: 1 }}
                placeholder="Tags (komma-separeret, fx ugc, pain-point)"
                value={tagsDraft}
                onChange={(e) => setTagsDraft(e.target.value)}
              />
              <button
                type="button"
                className="flk-btn flk-btn-primary"
                onClick={() => void saveNotes()}
              >
                Gem noter
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
