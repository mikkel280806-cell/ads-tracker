import React, { useState } from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpAdDetail,
} from "../types";
import {
  IconBookmark,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconExternal,
  IconMic,
} from "../icons";

export function AdDetailView({
  ad,
  ctx,
}: {
  ad: McpAdDetail;
  ctx: AppActionsContext;
}) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [failedVideoKey, setFailedVideoKey] = useState<string | null>(null);
  const [savedFolderIds, setSavedFolderIds] = useState<string[]>(
    ad.folders.map((f) => f.id)
  );
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState(ad.transcript || "");
  const [hook03, setHook03] = useState(ad.hook_0_3s || "");

  const cards =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length > 0
      ? ad.carousel_cards
      : null;
  const activeSlide = cards ? cards[slideIdx] || cards[0] : null;

  const metaUrl = ad.external_ad_id
    ? `https://www.facebook.com/ads/library/?id=${encodeURIComponent(ad.external_ad_id)}`
    : ad.source_url || "";

  const metricParts: string[] = [];
  if (ad.active_days > 0) metricParts.push(`${ad.active_days}d`);
  if (ad.duplicated_count > 1)
    metricParts.push(`${ad.duplicated_count} varianter`);
  if (ad.spend_dkk?.formattedTotal)
    metricParts.push(`Est. ${ad.spend_dkk.formattedTotal}`);
  if (ad.ranking?.impressions)
    metricParts.push(`${fmtCompact(ad.ranking.impressions)} reach`);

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
      ctx.toast("Transskription klar");
    }
  };

  const hasExistingNotes = Boolean(
    ad.user_notes?.trim() || (ad.tags && ad.tags.length > 0)
  );
  const availableFolders = ad.all_folders || [];

  return (
    <div className="flk-inspector-grid">
      {/* LEFT: Media */}
      <div className="flk-inspector-media">
        {activeSlide ? (
          activeSlide.media_type === "video" &&
          activeSlide.media_url &&
          failedVideoKey !== `${ad.id}:${slideIdx}` ? (
            <video
              src={activeSlide.media_url}
              poster={activeSlide.thumbnail_url || undefined}
              controls
              playsInline
              onError={() => setFailedVideoKey(`${ad.id}:${slideIdx}`)}
            />
          ) : (
            <img
              src={
                activeSlide.media_type === "video"
                  ? activeSlide.thumbnail_url
                  : activeSlide.media_url || activeSlide.thumbnail_url
              }
              alt={activeSlide.headline || ad.brand_name}
            />
          )
        ) : ad.media_type === "video" &&
          ad.media_url &&
          failedVideoKey !== `${ad.id}:0` ? (
          <video
            src={ad.media_url}
            poster={ad.thumbnail_url || undefined}
            controls
            playsInline
            onError={() => setFailedVideoKey(`${ad.id}:0`)}
          />
        ) : (
          <img
            src={
              ad.media_type === "video"
                ? ad.thumbnail_url
                : ad.media_url || ad.thumbnail_url
            }
            alt={ad.headline || ad.brand_name}
          />
        )}

        {cards && cards.length > 1 && (
          <div className="flk-carousel-bar">
            <button
              type="button"
              className="flk-carousel-arrow"
              aria-label="Forrige slide"
              onClick={() =>
                setSlideIdx((i) => (i - 1 + cards.length) % cards.length)
              }
            >
              <IconChevronLeft size={13} />
            </button>
            <span>
              {slideIdx + 1} / {cards.length}
            </span>
            <button
              type="button"
              className="flk-carousel-arrow"
              aria-label="Næste slide"
              onClick={() => setSlideIdx((i) => (i + 1) % cards.length)}
            >
              <IconChevronRight size={13} />
            </button>
          </div>
        )}
      </div>

      {/* RIGHT: Clean details */}
      <div className="flk-stack" style={{ gap: 12 }}>
        {/* Brand + Metrics */}
        <div className="flk-stack" style={{ gap: 4 }}>
          <div className="flk-row flk-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="flk-link-btn"
              style={{
                color: "var(--flk-text)",
                fontSize: 15,
                fontWeight: 600,
                letterSpacing: "-0.02em",
              }}
              onClick={() =>
                void ctx.callTool("get_shop_intelligence", {
                  brand: ad.brand_id,
                })
              }
            >
              <span>{ad.brand_name}</span>
            </button>
            {ad.ranking?.brandRank && (
              <span className="flk-pill flk-pill-accent">
                #{ad.ranking.brandRank}
              </span>
            )}
          </div>

          {metricParts.length > 0 && (
            <div className="flk-muted" style={{ fontSize: 12, fontWeight: 500 }}>
              {metricParts.join(" · ")}
            </div>
          )}
        </div>

        {/* 0–3s Hook & Transcript (or subtle Transskriber button) */}
        {hook03 && (
          <div className="flk-stack" style={{ gap: 4 }}>
            <span className="flk-section-label">0–3s Hook</span>
            <div className="flk-quote">“{hook03}”</div>
          </div>
        )}

        {transcript ? (
          <div className="flk-stack" style={{ gap: 4 }}>
            <div className="flk-between">
              <span className="flk-section-label">Transskription</span>
              <button
                type="button"
                className="flk-icon-btn"
                title="Kopier transskription"
                onClick={() => void copyStr("tr", transcript)}
              >
                {copiedKey === "tr" ? (
                  <IconCheck size={12} />
                ) : (
                  <IconCopy size={12} />
                )}
              </button>
            </div>
            <div
              style={{
                fontSize: 12,
                lineHeight: 1.55,
                whiteSpace: "pre-wrap",
                maxHeight: 150,
                overflowY: "auto",
                color: "var(--flk-text-sub)",
              }}
            >
              {transcript}
            </div>
          </div>
        ) : (
          ad.media_type === "video" && (
            <div>
              <button
                type="button"
                className="flk-btn"
                disabled={transcribing}
                onClick={() => void runTranscribe()}
              >
                <IconMic size={12} />
                <span>{transcribing ? "Transskriberer..." : "Transskriber"}</span>
              </button>
            </div>
          )
        )}

        {/* Clean Ad Copy */}
        {(ad.headline || ad.primary_text) && (
          <div className="flk-stack" style={{ gap: 4 }}>
            <div className="flk-between">
              <span className="flk-section-label">Annoncetekst</span>
              <button
                type="button"
                className="flk-icon-btn"
                title="Kopier tekst"
                onClick={() =>
                  void copyStr(
                    "copy",
                    [ad.headline, ad.primary_text].filter(Boolean).join("\n\n")
                  )
                }
              >
                {copiedKey === "copy" ? (
                  <IconCheck size={12} />
                ) : (
                  <IconCopy size={12} />
                )}
              </button>
            </div>
            {ad.headline && (
              <div style={{ fontWeight: 600, fontSize: 13 }}>{ad.headline}</div>
            )}
            {ad.primary_text && (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.55,
                  whiteSpace: "pre-wrap",
                  maxHeight: 160,
                  overflowY: "auto",
                  color: "var(--flk-text-sub)",
                }}
              >
                {ad.primary_text}
              </div>
            )}
          </div>
        )}

        {/* Existing Notes/Tags (only if already saved) */}
        {hasExistingNotes && (
          <div className="flk-stack" style={{ gap: 4 }}>
            <span className="flk-section-label">Noter</span>
            {ad.user_notes?.trim() && (
              <div style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>
                {ad.user_notes}
              </div>
            )}
            {ad.tags.length > 0 && (
              <div className="flk-row flk-wrap" style={{ gap: 5 }}>
                {ad.tags.map((t) => (
                  <span key={t} className="flk-pill">
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Clean External Links + Optional Collapsible Folder Pill */}
        <div
          className="flk-row flk-wrap"
          style={{
            gap: 8,
            paddingTop: 6,
            borderTop: "1px solid var(--flk-border)",
          }}
        >
          {ad.landing_page_url && (
            <button
              type="button"
              className="flk-btn"
              onClick={() => ctx.openLink(ad.landing_page_url)}
            >
              <span>{cleanHost(ad.landing_page_url)}</span>
              <IconExternal size={11} />
            </button>
          )}
          {metaUrl && (
            <button
              type="button"
              className="flk-btn"
              onClick={() => ctx.openLink(metaUrl)}
            >
              <span>Meta Ad Library</span>
              <IconExternal size={11} />
            </button>
          )}
          {availableFolders.length > 0 && (
            <button
              type="button"
              className={`flk-pill flk-pill-btn${
                savedFolderIds.length > 0 ? " flk-pill-accent" : ""
              }`}
              style={{ padding: "5px 10px" }}
              onClick={() => setFolderPickerOpen((o) => !o)}
            >
              <IconBookmark size={11} />
              <span>
                {savedFolderIds.length > 0
                  ? `Gemt (${savedFolderIds.length})`
                  : "Gem i mappe"}
              </span>
            </button>
          )}
        </div>

        {folderPickerOpen && availableFolders.length > 0 && (
          <div className="flk-row flk-wrap" style={{ gap: 5 }}>
            {availableFolders.map((f) => {
              const active = savedFolderIds.includes(f.id);
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`flk-pill flk-pill-btn${
                    active ? " flk-pill-accent" : ""
                  }`}
                  style={{ padding: "4px 9px" }}
                  onClick={() => void toggleFolder(f.id, f.name)}
                >
                  {active && <IconCheck size={11} />}
                  <span>{f.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
