import React, { useEffect, useRef, useState } from "react";
import {
  cleanHost,
  fmtCompact,
  formatReadableScript,
  isUserVisibleTag,
  type AppActionsContext,
  type McpAdAiAnalysis,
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
  IconPlay,
} from "../icons";
import { BrandAvatar } from "./AdsView";

const TRIGGER_LABELS: Array<{
  key: keyof McpAdAiAnalysis["scores"];
  label: string;
}> = [
  { key: "curiosity", label: "Curiosity" },
  { key: "empowerment", label: "Empowerment" },
  { key: "achievement", label: "Achievement" },
  { key: "fear", label: "Fear" },
  { key: "urgency", label: "Urgency" },
  { key: "nurturance", label: "Nurturance" },
];

export function AdDetailView({
  ad,
  focusSection = "overview",
  analysisNotice,
  ctx,
}: {
  ad: McpAdDetail;
  focusSection?: "overview" | "analysis";
  analysisNotice?: string | null;
  ctx: AppActionsContext;
}) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [failedVideoKey, setFailedVideoKey] = useState<string | null>(null);
  const [failedImgKey, setFailedImgKey] = useState<string | null>(null);
  const [savedFolderIds, setSavedFolderIds] = useState<string[]>(
    ad.folders.map((f) => f.id)
  );
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState(ad.transcript || "");
  const [hook03, setHook03] = useState(ad.hook_0_3s || "");
  const [contentTab, setContentTab] = useState<"script" | "copy">(
    ad.transcript ? "script" : "copy"
  );
  const [expanded, setExpanded] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audioEl = audioRef.current;
    return () => {
      if (audioEl) {
        audioEl.pause();
        audioEl.currentTime = 0;
      }
    };
  }, [ad.id, slideIdx, playing]);

  const cards =
    Array.isArray(ad.carousel_cards) && ad.carousel_cards.length > 0
      ? ad.carousel_cards
      : null;
  const safeSlideIdx = cards ? Math.min(slideIdx, cards.length - 1) : 0;
  const activeSlide = cards ? cards[safeSlideIdx] : null;

  const mediaKey = `${ad.id}:${safeSlideIdx}`;
  const activeMediaType = activeSlide ? activeSlide.media_type : ad.media_type;
  const activeMediaUrl = activeSlide ? activeSlide.media_url : ad.media_url;
  const activeThumbUrl = activeSlide
    ? activeSlide.thumbnail_url ||
      (activeSlide.media_type !== "video" ? activeSlide.media_url : "") ||
      ad.thumbnail_url ||
      ""
    : ad.thumbnail_url ||
      (ad.media_type !== "video" ? ad.media_url : "") ||
      "";

  const isPlayableVideo =
    activeMediaType === "video" &&
    Boolean(activeMediaUrl) &&
    failedVideoKey !== mediaKey;
  const showThumb = Boolean(activeThumbUrl) && failedImgKey !== mediaKey;
  const syncAudio =
    Boolean(ad.audio_url) && isPlayableVideo && (!cards || safeSlideIdx === 0);

  const stepSlide = (delta: number) => {
    if (!cards) return;
    setPlaying(false);
    setSlideIdx((i) => (i + delta + cards.length) % cards.length);
  };

  const metaUrl = ad.external_ad_id
    ? `https://www.facebook.com/ads/library/?id=${encodeURIComponent(ad.external_ad_id)}`
    : ad.source_url || "";

  const brandRank = ad.ranking?.brandRank ?? null;
  const medalRank =
    brandRank === 1 || brandRank === 2 || brandRank === 3 ? brandRank : null;

  const ai = ad.ai_analysis || null;
  const formatSummaryValue =
    ai?.creative_format ||
    ai?.content_style ||
    (ad.media_type === "video"
      ? ad.duration_seconds
        ? `Video · ${ad.duration_seconds}s`
        : "Video"
      : ad.media_type === "carousel"
        ? "Carousel"
        : "Static");

  const metrics: Array<{ label: string; value: string }> = [];
  if (ad.spend_dkk?.formattedTotal) {
    metrics.push({ label: "EST. SPEND", value: ad.spend_dkk.formattedTotal });
  }
  if (ad.ranking?.impressions && ad.ranking.impressions > 0) {
    metrics.push({
      label: "REACH",
      value: fmtCompact(ad.ranking.impressions),
    });
  }
  if (ad.duplicated_count > 1) {
    metrics.push({ label: "VARIANTER", value: `${ad.duplicated_count}x` });
  }
  if (metrics.length < 4 && formatSummaryValue) {
    metrics.push({ label: "FORMAT", value: formatSummaryValue });
  }
  const visibleMetrics = metrics.slice(0, 4);

  const description = (ad.link_description || "").trim();
  const hasCopy = Boolean(
    ad.headline?.trim() || ad.primary_text?.trim() || description
  );
  const hasTranscript = Boolean(transcript.trim());
  const showScriptCard =
    hasTranscript || hasCopy || Boolean(hook03) || ad.media_type === "video";

  const activeTab: "script" | "copy" =
    hasTranscript || ad.media_type === "video"
      ? hasCopy && contentTab === "copy"
        ? "copy"
        : hasTranscript
          ? "script"
          : contentTab
      : "copy";

  const scriptParagraphs = formatReadableScript(transcript);
  const copyParagraphs = formatReadableScript(ad.primary_text);

  const copyPayload =
    activeTab === "script"
      ? transcript.trim()
      : [ad.primary_text, ad.headline, description]
          .filter(Boolean)
          .join("\n\n")
          .trim();

  const activeCharCount =
    activeTab === "script"
      ? transcript.trim().length
      : (ad.primary_text || "").trim().length;
  const isLongText =
    activeCharCount > 240 ||
    (activeTab === "script" ? scriptParagraphs.length : copyParagraphs.length) >= 3;

  const visibleTags = (ad.tags || []).filter(isUserVisibleTag);
  const hasVisibleNotes = Boolean(ad.user_notes?.trim() || visibleTags.length > 0);
  const availableFolders = ad.all_folders || [];

  const copyStr = async (key: string, val: string) => {
    if (!val) return;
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
      setContentTab("script");
      if (res.hook) setHook03(res.hook);
      ctx.toast("Transskription klar");
    }
  };

  const aiMetaItems: Array<{ label: string; value: string }> = [];
  if (ai) {
    const formatVal = ai.creative_format || ai.content_style;
    if (formatVal) aiMetaItems.push({ label: "FORMAT", value: formatVal });
    if (ai.funnel_stage) aiMetaItems.push({ label: "FUNNEL", value: ai.funnel_stage });
    if (ai.awareness_level) {
      aiMetaItems.push({ label: "AWARENESS", value: ai.awareness_level });
    }
    const personaParts = [ai.persona?.gender, ai.persona?.age_range]
      .filter(Boolean)
      .join(" · ");
    if (personaParts) {
      aiMetaItems.push({ label: "MÅLGRUPPE", value: personaParts });
    }
  }
  const aiSummaryText = ai?.scene_description?.trim() || ai?.semantic_summary?.trim() || "";
  const aiTakeaways = Array.isArray(ai?.key_takeaways)
    ? ai.key_takeaways.filter(Boolean).slice(0, 3)
    : [];

  return (
    <div className="flk-detail-grid">
      {/* LEFT: Minimalist Flake Ad Card */}
      <article className="flk-card flk-detail-ad-card">
        <div className="flk-ad-header">
          <button
            type="button"
            className="flk-ad-brand-btn"
            onClick={() =>
              void ctx.callTool("get_shop_intelligence", { brand: ad.brand_id })
            }
            title={`Åbn ${ad.brand_name}`}
          >
            <div className="flk-ad-avatar-wrap">
              <BrandAvatar
                round
                size="sm"
                name={ad.brand_name}
                logoUrl={ad.brand_logo_url}
                websiteUrl={ad.brand_website_url || ad.landing_page_url}
                initials={ad.brand_avatar_initials}
                color={ad.brand_avatar_color}
              />
              {medalRank && (
                <span className={`flk-medal flk-medal-${medalRank}`}>
                  {medalRank}
                </span>
              )}
            </div>
            <span className="flk-ad-brand">{ad.brand_name}</span>
          </button>

          {ad.active_days > 0 && (
            <span className="flk-days-pill">
              <span
                className={`flk-days-dot${
                  ad.is_active ? "" : " flk-days-dot-inactive"
                }`}
              />
              {ad.active_days} D
            </span>
          )}
        </div>

        <div className="flk-ad-media-wrap">
          <div className="flk-ad-frame">
            {playing && isPlayableVideo ? (
              <>
                <video
                  key={activeMediaUrl}
                  src={activeMediaUrl}
                  poster={showThumb ? activeThumbUrl : undefined}
                  controls
                  autoPlay
                  playsInline
                  className="flk-ad-video-playing"
                  onPlay={(e) => {
                    const a = audioRef.current;
                    if (!a) return;
                    a.currentTime = e.currentTarget.currentTime;
                    a.muted = e.currentTarget.muted;
                    a.volume = e.currentTarget.volume;
                    a.playbackRate = e.currentTarget.playbackRate;
                    a.play().catch(() => {});
                  }}
                  onPause={() => audioRef.current?.pause()}
                  onSeeked={(e) => {
                    const a = audioRef.current;
                    if (a) a.currentTime = e.currentTarget.currentTime;
                  }}
                  onVolumeChange={(e) => {
                    const a = audioRef.current;
                    if (!a) return;
                    a.muted = e.currentTarget.muted;
                    a.volume = e.currentTarget.volume;
                  }}
                  onRateChange={(e) => {
                    const a = audioRef.current;
                    if (a) a.playbackRate = e.currentTarget.playbackRate;
                  }}
                  onWaiting={() => audioRef.current?.pause()}
                  onPlaying={(e) => {
                    const a = audioRef.current;
                    if (!a) return;
                    a.currentTime = e.currentTarget.currentTime;
                    a.play().catch(() => {});
                  }}
                  onEnded={() => {
                    const a = audioRef.current;
                    if (a) {
                      a.pause();
                      a.currentTime = 0;
                    }
                  }}
                  onTimeUpdate={(e) => {
                    const a = audioRef.current;
                    if (!a || e.currentTarget.paused) return;
                    if (Math.abs(a.currentTime - e.currentTarget.currentTime) > 0.18) {
                      a.currentTime = e.currentTarget.currentTime;
                    }
                  }}
                  onError={() => {
                    setFailedVideoKey(mediaKey);
                    setPlaying(false);
                  }}
                />
                {syncAudio && ad.audio_url && (
                  <audio
                    ref={audioRef}
                    src={ad.audio_url}
                    preload="auto"
                    style={{ display: "none" }}
                  />
                )}
              </>
            ) : showThumb ? (
              <img
                src={activeThumbUrl}
                alt={activeSlide?.headline || ad.headline || ad.brand_name}
                className={`flk-ad-img${isPlayableVideo ? " flk-ad-clickable" : ""}`}
                onClick={isPlayableVideo ? () => setPlaying(true) : undefined}
                onError={() => setFailedImgKey(mediaKey)}
              />
            ) : isPlayableVideo ? (
              <div
                className="flk-ad-poster-wrap flk-ad-clickable"
                onClick={() => setPlaying(true)}
              >
                <video
                  src={activeMediaUrl}
                  preload="metadata"
                  playsInline
                  muted
                  className="flk-ad-video-poster"
                  onError={() => setFailedVideoKey(mediaKey)}
                />
              </div>
            ) : (
              <div className="flk-ad-empty">Ingen preview</div>
            )}

            {isPlayableVideo && !playing && (
              <button
                type="button"
                className="flk-play-btn"
                aria-label={`Afspil video fra ${ad.brand_name}`}
                onClick={() => setPlaying(true)}
              >
                <IconPlay size={15} />
              </button>
            )}

            {cards && cards.length > 1 && (
              <>
                <span className="flk-media-badge">
                  {safeSlideIdx + 1}/{cards.length}
                </span>
                <button
                  type="button"
                  className="flk-carousel-arrow flk-carousel-arrow-left"
                  aria-label="Forrige slide"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepSlide(-1);
                  }}
                >
                  <IconChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  className="flk-carousel-arrow flk-carousel-arrow-right"
                  aria-label="Næste slide"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepSlide(1);
                  }}
                >
                  <IconChevronRight size={13} />
                </button>
              </>
            )}
          </div>
        </div>

        {(ad.landing_page_url || metaUrl || availableFolders.length > 0) && (
          <div className="flk-detail-card-foot">
            <div className="flk-row flk-wrap" style={{ gap: 10, minWidth: 0 }}>
              {ad.landing_page_url && (
                <button
                  type="button"
                  className="flk-link-btn"
                  onClick={() => ctx.openLink(ad.landing_page_url)}
                >
                  <span className="flk-truncate" style={{ maxWidth: 112 }}>
                    {cleanHost(ad.landing_page_url)}
                  </span>
                  <IconExternal size={10} />
                </button>
              )}
              {metaUrl && (
                <button
                  type="button"
                  className="flk-link-btn"
                  onClick={() => ctx.openLink(metaUrl)}
                >
                  <span>Meta</span>
                  <IconExternal size={10} />
                </button>
              )}
            </div>

            {availableFolders.length > 0 && (
              <button
                type="button"
                className={`flk-pill flk-pill-btn${
                  savedFolderIds.length > 0 ? " flk-pill-accent" : ""
                }`}
                onClick={() => setFolderPickerOpen((o) => !o)}
              >
                <IconBookmark size={10} />
                <span>
                  {savedFolderIds.length > 0
                    ? `Gemt (${savedFolderIds.length})`
                    : "Gem"}
                </span>
              </button>
            )}
          </div>
        )}

        {folderPickerOpen && availableFolders.length > 0 && (
          <div className="flk-detail-folder-drawer flk-folder-tree-picker">
            {availableFolders.map((f) => {
              const active = savedFolderIds.includes(f.id);
              const depth = f.depth ?? 0;
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`flk-folder-tree-row${
                    active ? " flk-folder-tree-row-active" : ""
                  }`}
                  style={{ paddingLeft: 9 + depth * 12 }}
                  onClick={() => void toggleFolder(f.id, f.path || f.name)}
                >
                  <span className="flk-row" style={{ gap: 6, minWidth: 0 }}>
                    {depth > 0 && <span className="flk-tree-elbow">↳</span>}
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 9999,
                        backgroundColor: f.accent_color || "#0027eb",
                        flexShrink: 0,
                      }}
                    />
                    <span className="flk-truncate">{f.name}</span>
                  </span>
                  {active && <IconCheck size={11} />}
                </button>
              );
            })}
          </div>
        )}
      </article>

      {/* RIGHT: Straight-to-the-point Flake Cards */}
      <div className="flk-stack" style={{ gap: 10, minWidth: 0 }}>
        {/* CARD 1: Key Metrics */}
        {visibleMetrics.length > 0 && (
          <section className="flk-card flk-card-pad-sm">
            <div className="flk-detail-metrics-row">
              {visibleMetrics.map((m) => (
                <div key={m.label} className="flk-brand-kpi">
                  <span className="flk-brand-kpi-label">{m.label}</span>
                  <span
                    className="flk-brand-kpi-val"
                    style={{ fontSize: 16, marginTop: 3 }}
                  >
                    {m.value}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* CARD 2: AI Analyse (format, funnel, awareness, scene/summary, takeaways, triggers) */}
        {(ai || analysisNotice) && (
          <section className="flk-card flk-card-pad">
            <div className="flk-stack" style={{ gap: 11 }}>
              <div className="flk-between">
                <span className="flk-section-label">AI Analyse</span>
                {ai?.is_ai_generated === "yes" && (
                  <span className="flk-muted" style={{ fontSize: 11 }}>
                    AI-genereret
                  </span>
                )}
              </div>

              {ai ? (
                <>
                  {aiMetaItems.length > 0 && (
                    <div className="flk-meta-grid">
                      {aiMetaItems.map((item) => (
                        <div key={item.label} className="flk-meta-cell">
                          <span className="flk-brand-kpi-label">{item.label}</span>
                          <span className="flk-meta-val">{item.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {aiSummaryText && (
                    <p className="flk-prose-summary">{aiSummaryText}</p>
                  )}

                  {aiTakeaways.length > 0 && (
                    <div className="flk-takeaways">
                      <span className="flk-section-label">Takeaways</span>
                      <div className="flk-takeaways-list">
                        {aiTakeaways.map((item, idx) => (
                          <div key={idx} className="flk-takeaway-item">
                            <span className="flk-takeaway-dot" />
                            <span>{item}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {focusSection === "analysis" && ai.scores && (
                    <div className="flk-trigger-grid">
                      {TRIGGER_LABELS.map((tr) => {
                        const score = Math.max(
                          0,
                          Math.min(100, Math.round(ai.scores[tr.key] ?? 0))
                        );
                        return (
                          <div key={tr.key} className="flk-trigger-cell">
                            <div className="flk-between" style={{ gap: 4 }}>
                              <span className="flk-trigger-label">{tr.label}</span>
                              <span className="flk-trigger-score">{score}</span>
                            </div>
                            <div className="flk-trigger-track">
                              <div
                                className="flk-trigger-fill"
                                style={{ width: `${score}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div className="flk-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {analysisNotice}
                </div>
              )}
            </div>
          </section>
        )}

        {/* CARD 3: Hook + Script / Annoncetekst */}
        {showScriptCard && (
          <section className="flk-card flk-card-pad">
            <div className="flk-stack" style={{ gap: 11 }}>
              <div className="flk-between">
                {(hasTranscript || ad.media_type === "video") && hasCopy ? (
                  <div className="flk-seg" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "script"}
                      className={`flk-seg-btn${
                        activeTab === "script" ? " flk-seg-btn-active" : ""
                      }`}
                      onClick={() => {
                        setContentTab("script");
                        setExpanded(false);
                      }}
                    >
                      Script
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "copy"}
                      className={`flk-seg-btn${
                        activeTab === "copy" ? " flk-seg-btn-active" : ""
                      }`}
                      onClick={() => {
                        setContentTab("copy");
                        setExpanded(false);
                      }}
                    >
                      Annoncetekst
                    </button>
                  </div>
                ) : (
                  <span className="flk-section-label">
                    {activeTab === "script" ? "Script" : "Annoncetekst"}
                  </span>
                )}

                {copyPayload && (
                  <button
                    type="button"
                    className="flk-icon-btn"
                    title="Kopier"
                    aria-label="Kopier"
                    onClick={() => void copyStr(activeTab, copyPayload)}
                  >
                    {copiedKey === activeTab ? (
                      <IconCheck size={12} />
                    ) : (
                      <IconCopy size={12} />
                    )}
                  </button>
                )}
              </div>

              {activeTab === "script" && hook03 && (
                <div className="flk-hook-box">
                  <div className="flk-between" style={{ gap: 8 }}>
                    <span className="flk-section-label">0–3s Hook</span>
                    <button
                      type="button"
                      className="flk-icon-btn"
                      title="Kopier hook"
                      aria-label="Kopier hook"
                      onClick={() => void copyStr("hook", hook03)}
                    >
                      {copiedKey === "hook" ? (
                        <IconCheck size={11} />
                      ) : (
                        <IconCopy size={11} />
                      )}
                    </button>
                  </div>
                  <div className="flk-hook-box-text">“{hook03}”</div>
                </div>
              )}

              {activeTab === "script" ? (
                hasTranscript ? (
                  <div>
                    <div
                      className={`flk-prose${
                        !expanded && isLongText ? " flk-text-collapse" : ""
                      }`}
                    >
                      {scriptParagraphs.map((para, idx) => (
                        <p key={idx}>{para}</p>
                      ))}
                    </div>
                    {isLongText && (
                      <button
                        type="button"
                        className="flk-text-toggle"
                        onClick={() => setExpanded((e) => !e)}
                      >
                        {expanded ? "Vis mindre" : "Vis hele"}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flk-between flk-wrap" style={{ gap: 10 }}>
                    <span className="flk-muted" style={{ fontSize: 12 }}>
                      Ingen transskription endnu
                    </span>
                    <button
                      type="button"
                      className="flk-btn"
                      disabled={transcribing}
                      onClick={() => void runTranscribe()}
                    >
                      <IconMic size={12} />
                      <span>
                        {transcribing ? "Transskriberer..." : "Transskriber video"}
                      </span>
                    </button>
                  </div>
                )
              ) : (
                hasCopy && (
                  <div className="flk-stack" style={{ gap: 8 }}>
                    {ad.primary_text?.trim() && (
                      <div className="flk-hook-box">
                        <div className="flk-between" style={{ gap: 8 }}>
                          <span className="flk-section-label">Copy</span>
                          <button
                            type="button"
                            className="flk-icon-btn"
                            title="Kopier copy"
                            aria-label="Kopier copy"
                            onClick={() =>
                              void copyStr("copy_text", ad.primary_text.trim())
                            }
                          >
                            {copiedKey === "copy_text" ? (
                              <IconCheck size={11} />
                            ) : (
                              <IconCopy size={11} />
                            )}
                          </button>
                        </div>
                        <div
                          className={`flk-prose${
                            !expanded && isLongText ? " flk-text-collapse" : ""
                          }`}
                        >
                          {copyParagraphs.map((para, idx) => (
                            <p key={idx}>{para}</p>
                          ))}
                        </div>
                        {isLongText && (
                          <button
                            type="button"
                            className="flk-text-toggle"
                            onClick={() => setExpanded((e) => !e)}
                          >
                            {expanded ? "Vis mindre" : "Vis hele"}
                          </button>
                        )}
                      </div>
                    )}
                    {ad.headline?.trim() && (
                      <div className="flk-hook-box">
                        <div className="flk-between" style={{ gap: 8 }}>
                          <span className="flk-section-label">Headline</span>
                          <button
                            type="button"
                            className="flk-icon-btn"
                            title="Kopier headline"
                            aria-label="Kopier headline"
                            onClick={() =>
                              void copyStr("copy_headline", ad.headline.trim())
                            }
                          >
                            {copiedKey === "copy_headline" ? (
                              <IconCheck size={11} />
                            ) : (
                              <IconCopy size={11} />
                            )}
                          </button>
                        </div>
                        <div className="flk-hook-box-text">{ad.headline}</div>
                      </div>
                    )}
                    {description && (
                      <div className="flk-hook-box">
                        <div className="flk-between" style={{ gap: 8 }}>
                          <span className="flk-section-label">Description</span>
                          <button
                            type="button"
                            className="flk-icon-btn"
                            title="Kopier description"
                            aria-label="Kopier description"
                            onClick={() =>
                              void copyStr("copy_description", description)
                            }
                          >
                            {copiedKey === "copy_description" ? (
                              <IconCheck size={11} />
                            ) : (
                              <IconCopy size={11} />
                            )}
                          </button>
                        </div>
                        <div className="flk-hook-box-text">{description}</div>
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
          </section>
        )}

        {/* CARD 4: Noter & Tags */}
        {hasVisibleNotes && (
          <section className="flk-card flk-card-pad-sm">
            <div className="flk-stack" style={{ gap: 7 }}>
              <span className="flk-section-label">Noter</span>
              {ad.user_notes?.trim() && (
                <div className="flk-prose">
                  <p>{ad.user_notes.trim()}</p>
                </div>
              )}
              {visibleTags.length > 0 && (
                <div className="flk-row flk-wrap" style={{ gap: 5 }}>
                  {visibleTags.map((t) => (
                    <span key={t} className="flk-pill">
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
