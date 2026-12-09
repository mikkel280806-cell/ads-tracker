"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  ChevronDown,
  ChevronUp,
  Eye,
  Film,
  GitBranch,
  Info,
  KeyRound,
  Layers,
  Tag,
  Target,
  User,
  X,
} from "lucide-react";
import type { Ad, AdAiAnalysis, AdFunnelStage } from "@/lib/types";
import { detectSeasonalSale } from "@/lib/seasonal-sales";

interface AiAnalysisPanelProps {
  ad: Ad;
  onUpdateAd: (adId: string, patch: Partial<Ad>) => void;
}

type ScoreKey = keyof AdAiAnalysis["scores"];

interface AxisDef {
  key: ScoreKey;
  label: string;
  angleDeg: number;
  title: string;
  description: string;
}

// Clockwise from top (-90 deg):
// CURIOSITY (top), EMPOWERMENT (top-right), ACHIEVEMENT (bottom-right),
// FEAR (bottom), URGENCY (bottom-left), NURTURANCE (top-left)
const RADAR_AXES: AxisDef[] = [
  {
    key: "curiosity",
    label: "CURIOSITY",
    angleDeg: -90,
    title: "Curiosity (Nysgerrighed)",
    description:
      "Hvor effektivt annoncen bryder mønsteret, vækker nysgerrighed og skaber et videnshul i de første sekunder, så seeren bliver hængende.",
  },
  {
    key: "empowerment",
    label: "EMPOWERMENT",
    angleDeg: -30,
    title: "Empowerment (Handlekraft)",
    description:
      "Hvor meget annoncen giver seeren følelsen af kontrol, selvtillid og frihed til at forbedre sin hverdag med produktet.",
  },
  {
    key: "achievement",
    label: "ACHIEVEMENT",
    angleDeg: 30,
    title: "Achievement (Resultater)",
    description:
      "Hvor tydeligt annoncen viser konkrete resultater, fremgang, før/efter-bevis eller målbar værdi ved at vælge løsningen.",
  },
  {
    key: "fear",
    label: "FEAR",
    angleDeg: 90,
    title: "Fear (Smertepunkt & FOMO)",
    description:
      "Hvor stærkt annoncen spiller på frustrationer, risiko, konsekvenser eller frygten for at gå glip af noget, hvis problemet ikke løses.",
  },
  {
    key: "urgency",
    label: "URGENCY",
    angleDeg: 150,
    title: "Urgency (Tidspres)",
    description:
      "Hvor meget annoncen presser på for hurtig handling nu – f.eks. via tidsbegrænset tilbud, knaphed eller en skarp call-to-action.",
  },
  {
    key: "nurturance",
    label: "NURTURANCE",
    angleDeg: 210,
    title: "Nurturance (Omsorg & Tryghed)",
    description:
      "Hvor meget annoncen appellerer til varme, komfort, velvære, selvomsorg eller omsorg for familie og kæledyr.",
  },
];

function getScoreLevelLabel(score: number): string {
  if (score >= 75) return "Stærk driver";
  if (score >= 45) return "Moderat driver";
  return "Lav driver";
}

const RING_LEVELS = [0.25, 0.5, 0.75, 1];
const SVG_SIZE = 184;
const CENTER = SVG_SIZE / 2;
const MAX_RADIUS = 76;

function clampScore(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function polarPoint(angleDeg: number, radius: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: CENTER + radius * Math.cos(rad),
    y: CENTER + radius * Math.sin(rad),
  };
}

function polygonPoints(radii: number[]): string {
  return RADAR_AXES.map((axis, idx) => {
    const pt = polarPoint(axis.angleDeg, radii[idx] ?? 0);
    return `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
  }).join(" ");
}

function formatAnalyzedDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("da-DK", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function ScoreBadge({
  axisKey,
  label,
  score,
  selected,
  highlighted,
  onSelect,
  onHover,
}: {
  axisKey: ScoreKey;
  label: string;
  score: number;
  selected: boolean;
  highlighted: boolean;
  onSelect: (key: ScoreKey) => void;
  onHover: (key: ScoreKey | null) => void;
}) {
  const isStrong = score >= 65;
  const active = selected || highlighted;
  return (
    <button
      type="button"
      data-no-glass="true"
      aria-pressed={selected}
      onClick={() => onSelect(axisKey)}
      onMouseEnter={() => onHover(axisKey)}
      onMouseLeave={() => onHover(null)}
      className="group flex flex-col items-center gap-1 rounded-lg px-1 py-0.5 select-none transition-transform active:scale-95"
    >
      <span
        className={`inline-flex min-w-[30px] items-center justify-center rounded-md px-1.5 py-0.5 font-mono-num text-[11px] font-semibold leading-none transition-colors ${
          active
            ? "bg-[#0027eb] text-white ring-2 ring-[#0027eb]/20"
            : isStrong
              ? "bg-[#0027eb]/[0.1] text-[#0027eb]"
              : "bg-[#0027eb]/[0.06] text-[#0027eb]/80"
        }`}
      >
        {score}
      </span>
      <span
        className={`border-b border-dotted text-center text-[10px] font-semibold tracking-[0.04em] uppercase transition-colors ${
          active
            ? "border-[#0027eb]/50 text-[#0F172A]"
            : "border-[#CBD5E1] text-[#64748B] group-hover:text-[#0F172A]"
        }`}
      >
        {label}
      </span>
    </button>
  );
}

function RadarChart({ scores }: { scores: AdAiAnalysis["scores"] }) {
  const [hoveredAxis, setHoveredAxis] = useState<ScoreKey | null>(null);
  const [selectedAxis, setSelectedAxis] = useState<ScoreKey | null>(null);

  const toggleAxis = (key: ScoreKey) => {
    setSelectedAxis((prev) => (prev === key ? null : key));
  };

  const normalized = {
    curiosity: clampScore(scores.curiosity),
    empowerment: clampScore(scores.empowerment),
    achievement: clampScore(scores.achievement),
    fear: clampScore(scores.fear),
    urgency: clampScore(scores.urgency),
    nurturance: clampScore(scores.nurturance),
  };

  const activeAxisKey = selectedAxis ?? hoveredAxis;
  const activeAxisDef = activeAxisKey
    ? RADAR_AXES.find((a) => a.key === activeAxisKey) ?? null
    : null;
  const activeAxisScore = activeAxisDef ? normalized[activeAxisDef.key] : 0;

  const dataRadii = RADAR_AXES.map(
    (axis) => (normalized[axis.key] / 100) * MAX_RADIUS
  );
  const dataPolygon = polygonPoints(dataRadii);

  return (
    <div className="mx-auto flex w-full max-w-[360px] flex-col items-center py-1">
      {/* Top Axis: CURIOSITY */}
      <div className="mb-1.5">
        <ScoreBadge
          axisKey="curiosity"
          label="CURIOSITY"
          score={normalized.curiosity}
          selected={selectedAxis === "curiosity"}
          highlighted={activeAxisKey === "curiosity"}
          onSelect={toggleAxis}
          onHover={setHoveredAxis}
        />
      </div>

      {/* Middle Row: Left Labels · SVG Hexagon · Right Labels */}
      <div className="grid w-full grid-cols-[minmax(84px,1fr)_auto_minmax(84px,1fr)] items-center gap-1">
        {/* Left Column: NURTURANCE (top-left) & URGENCY (bottom-left) */}
        <div className="flex h-[156px] flex-col justify-between py-2.5 sm:h-[168px]">
          <ScoreBadge
            axisKey="nurturance"
            label="NURTURANCE"
            score={normalized.nurturance}
            selected={selectedAxis === "nurturance"}
            highlighted={activeAxisKey === "nurturance"}
            onSelect={toggleAxis}
            onHover={setHoveredAxis}
          />
          <ScoreBadge
            axisKey="urgency"
            label="URGENCY"
            score={normalized.urgency}
            selected={selectedAxis === "urgency"}
            highlighted={activeAxisKey === "urgency"}
            onSelect={toggleAxis}
            onHover={setHoveredAxis}
          />
        </div>

        {/* Pure Responsive SVG 6-Axis Radar */}
        <svg
          viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
          className="h-[156px] w-[156px] shrink-0 sm:h-[168px] sm:w-[168px]"
          role="img"
          aria-label={`Psykologisk profil: Curiosity ${normalized.curiosity}, Empowerment ${normalized.empowerment}, Achievement ${normalized.achievement}, Fear ${normalized.fear}, Urgency ${normalized.urgency}, Nurturance ${normalized.nurturance}`}
        >
          {/* Concentric Hexagonal Rings (25%, 50%, 75%, 100%) */}
          {RING_LEVELS.map((level) => {
            const ringR = MAX_RADIUS * level;
            const ringPts = polygonPoints(RADAR_AXES.map(() => ringR));
            return (
              <polygon
                key={level}
                points={ringPts}
                fill={level === 1 ? "#FAFBFD" : "none"}
                stroke={level === 1 ? "#E2E6EF" : "#ECEFF5"}
                strokeWidth={1}
              />
            );
          })}

          {/* Radial Axis Lines */}
          {RADAR_AXES.map((axis) => {
            const outer = polarPoint(axis.angleDeg, MAX_RADIUS);
            const active = activeAxisKey === axis.key;
            return (
              <line
                key={axis.key}
                x1={CENTER}
                y1={CENTER}
                x2={outer.x}
                y2={outer.y}
                stroke={active ? "rgba(0, 39, 235, 0.35)" : "#ECEFF5"}
                strokeWidth={active ? 1.25 : 1}
              />
            );
          })}

          {/* Translucent Flake Cobalt Data Polygon */}
          <polygon
            points={dataPolygon}
            fill="rgba(0, 39, 235, 0.14)"
            stroke="#0027eb"
            strokeWidth={1.75}
            strokeLinejoin="round"
          />

          {/* Crisp Vertex Dots + Touch-Friendly Hit Targets */}
          {RADAR_AXES.map((axis, idx) => {
            const pt = polarPoint(axis.angleDeg, dataRadii[idx]);
            const active = activeAxisKey === axis.key;
            return (
              <g
                key={axis.key}
                onClick={() => toggleAxis(axis.key)}
                onMouseEnter={() => setHoveredAxis(axis.key)}
                onMouseLeave={() => setHoveredAxis(null)}
                className="cursor-pointer"
              >
                <circle cx={pt.x} cy={pt.y} r={12} fill="transparent" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={active ? 4.5 : 3}
                  fill="#0027eb"
                  stroke="#FFFFFF"
                  strokeWidth={1.5}
                  className="transition-all"
                />
              </g>
            );
          })}
        </svg>

        {/* Right Column: EMPOWERMENT (top-right) & ACHIEVEMENT (bottom-right) */}
        <div className="flex h-[156px] flex-col justify-between py-2.5 sm:h-[168px]">
          <ScoreBadge
            axisKey="empowerment"
            label="EMPOWERMENT"
            score={normalized.empowerment}
            selected={selectedAxis === "empowerment"}
            highlighted={activeAxisKey === "empowerment"}
            onSelect={toggleAxis}
            onHover={setHoveredAxis}
          />
          <ScoreBadge
            axisKey="achievement"
            label="ACHIEVEMENT"
            score={normalized.achievement}
            selected={selectedAxis === "achievement"}
            highlighted={activeAxisKey === "achievement"}
            onSelect={toggleAxis}
            onHover={setHoveredAxis}
          />
        </div>
      </div>

      {/* Bottom Axis: FEAR */}
      <div className="mt-1.5">
        <ScoreBadge
          axisKey="fear"
          label="FEAR"
          score={normalized.fear}
          selected={selectedAxis === "fear"}
          highlighted={activeAxisKey === "fear"}
          onSelect={toggleAxis}
          onHover={setHoveredAxis}
        />
      </div>

      {/* Interactive Parameter Tooltip / Explanation */}
      {activeAxisDef ? (
        <div
          key={activeAxisDef.key}
          role="region"
          aria-live="polite"
          className="animate-view-in mt-3 w-full rounded-xl border border-[#E2E6EF] bg-[#FAFBFD] px-3 py-2.5 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="truncate text-[12px] font-semibold text-[#0F172A]">
                {activeAxisDef.title}
              </span>
              <span className="inline-flex items-center rounded-md bg-[#0027eb]/[0.09] px-1.5 py-0.5 font-mono-num text-[10.5px] font-semibold text-[#0027eb]">
                {activeAxisScore}/100 · {getScoreLevelLabel(activeAxisScore)}
              </span>
            </div>
            {selectedAxis && (
              <button
                type="button"
                data-no-glass="true"
                onClick={() => setSelectedAxis(null)}
                aria-label="Luk forklaring"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#64748B] transition-colors hover:bg-[#E2E6EF] hover:text-[#0F172A]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-[#475569]">
            {activeAxisDef.description}
          </p>
        </div>
      ) : (
        <p className="mt-2.5 inline-flex items-center gap-1 text-[11px] text-[#94A3B8]">
          <Info className="h-3 w-3 shrink-0" />
          <span>Tryk på et parameter for at se, hvad det betyder</span>
        </p>
      )}
    </div>
  );
}

function AnalysisSkeleton() {
  return (
    <div className="space-y-3.5">
      <div className="rounded-2xl border border-[#ECEFF5] bg-white p-4">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#0027eb]" />
            <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
              AI Analysis
            </h3>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0027eb]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0027eb]" />
            Analyserer...
          </span>
        </div>

        <div className="mx-auto flex max-w-[320px] flex-col items-center gap-3 py-2">
          <div className="skeleton-shimmer h-7 w-16 rounded-md" />
          <div className="flex w-full items-center justify-between gap-3">
            <div className="flex flex-col gap-10">
              <div className="skeleton-shimmer h-7 w-16 rounded-md" />
              <div className="skeleton-shimmer h-7 w-16 rounded-md" />
            </div>
            <div className="skeleton-shimmer h-[144px] w-[144px] rounded-full" />
            <div className="flex flex-col gap-10">
              <div className="skeleton-shimmer h-7 w-16 rounded-md" />
              <div className="skeleton-shimmer h-7 w-16 rounded-md" />
            </div>
          </div>
          <div className="skeleton-shimmer h-7 w-16 rounded-md" />
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-[#F1F5F9] pt-3.5">
          <div className="skeleton-shimmer h-3.5 w-24 rounded" />
          <div className="skeleton-shimmer h-7 w-36 rounded-lg" />
        </div>
      </div>

      <div className="rounded-2xl border border-[#EAECEF] bg-white p-4 space-y-2">
        <div className="skeleton-shimmer h-3.5 w-28 rounded" />
        <div className="skeleton-shimmer h-3.5 w-full rounded" />
        <div className="skeleton-shimmer h-3.5 w-4/5 rounded" />
      </div>

      <div className="rounded-2xl border border-[#EAECEF] bg-white p-4 space-y-2">
        <div className="skeleton-shimmer h-3.5 w-20 rounded" />
        <div className="skeleton-shimmer h-3.5 w-2/3 rounded" />
      </div>
    </div>
  );
}

function formatFunnelStageLabel(stage?: AdFunnelStage | string): string {
  switch ((stage || "").toUpperCase()) {
    case "TOF":
      return "Top of Funnel (TOF)";
    case "MOF":
      return "Middle of Funnel (MOF)";
    case "BOF":
      return "Bottom of Funnel (BOF)";
    default:
      return stage || "—";
  }
}

export function AiAnalysisPanel({ ad, onUpdateAd }: AiAnalysisPanelProps) {
  const [unconfiguredMsg, setUnconfiguredMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [targetExpanded, setTargetExpanded] = useState(false);
  const fetchedIdsRef = useRef<Set<string>>(new Set());

  const analysis = ad.ai_analysis;

  // Always-on automatic enrichment whenever an unanalyzed ad is opened (no manual button needed)
  useEffect(() => {
    if (analysis && analysis.creative_format && analysis.funnel_stage && analysis.awareness_level) {
      return;
    }
    if (fetchedIdsRef.current.has(ad.id)) {
      return;
    }
    fetchedIdsRef.current.add(ad.id);

    let active = true;
    const targetAdId = ad.id;

    fetch("/api/ai-analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adId: ad.id,
        ad,
        force: false,
      }),
    })
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (!active) return;
        if (!data) {
          setErrorMsg("Kunne ikke hente automatisk AI-berigelse lige nu.");
          return;
        }
        if (data.configured === false) {
          setUnconfiguredMsg(
            data.message ||
              "Automatisk AI-analyse og multimodal berigelse aktiveres, så snart GEMINI_API_KEY er tilføjet."
          );
          return;
        }
        if (data.ok && data.analysis) {
          onUpdateAd(targetAdId, {
            ai_analysis: data.analysis as AdAiAnalysis,
            ai_analyzed_at:
              data.analysis.analyzed_at || new Date().toISOString(),
          });
        } else if (!analysis) {
          setErrorMsg(
            data.error ||
              data.message ||
              "AI-analysen kunne ikke gennemføres lige nu."
          );
        }
      })
      .catch(() => {
        if (!active || analysis) return;
        setErrorMsg("Netværksfejl ved automatisk AI-berigelse.");
      });

    return () => {
      active = false;
    };
  }, [ad, analysis, onUpdateAd]);

  // State 1: Initial automatic enrichment running (no manual button)
  if (!analysis && !unconfiguredMsg && !errorMsg) {
    return <AnalysisSkeleton />;
  }

  // State 2: Graceful non-crashing notice while awaiting GEMINI_API_KEY or transient error
  if (!analysis) {
    return (
      <div className="rounded-2xl border border-[#EAECEF] bg-white p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#EAECEF] bg-[#F8FAFC] text-[#0F172A]">
            <KeyRound className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
              {unconfiguredMsg ? "AI Enrichment afventer Gemini API-nøgle" : "AI Enrichment"}
            </h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[#64748B]">
              {unconfiguredMsg || errorMsg}
            </p>
            {unconfiguredMsg && (
              <div className="mt-3 rounded-xl border border-[#EAECEF] bg-[#F8FAFC] px-3 py-2 font-mono-num text-[11px] text-[#334155]">
                GEMINI_API_KEY=AIza...
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // State 3: Always-on Data Enrichment + Foreplay-grade AI Analysis
  const targetText = analysis.creative_target || "";
  const isLongTarget = targetText.length > 96;
  const visibleTargetText =
    isLongTarget && !targetExpanded
      ? `${targetText.slice(0, 96).trimEnd()}…`
      : targetText;

  const takeaways = Array.isArray(analysis.key_takeaways)
    ? analysis.key_takeaways.filter(Boolean).slice(0, 5)
    : [];

  const visualTags = Array.from(
    new Set([
      ...(Array.isArray(analysis.visual_style) ? analysis.visual_style : []),
      ...(Array.isArray(analysis.visual_tags) ? analysis.visual_tags : []),
    ])
  ).slice(0, 10);
  const seasonalSale = detectSeasonalSale(ad, analysis);

  return (
    <div className="space-y-3.5">
      {/* Creative Taxonomy & Funnel Enrichment Card */}
      {(analysis.creative_format ||
        analysis.funnel_stage ||
        analysis.awareness_level ||
        seasonalSale ||
        analysis.scene_description ||
        visualTags.length > 0) && (
        <div className="space-y-3 rounded-2xl border border-[#ECEFF5] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-[#0F172A]" />
              <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
                Creative Data Enrichment
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {seasonalSale && (
                <span className="rounded-md border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 text-[10.5px] font-semibold text-[#92400E]">
                  {seasonalSale}
                </span>
              )}
              {analysis.is_ai_generated === "yes" && (
                <span className="rounded-md bg-[#0027eb]/[0.08] px-2 py-0.5 text-[10.5px] font-semibold text-[#0027eb]">
                  AI-Generated
                </span>
              )}
              {analysis.is_ai_generated === "no" && (
                <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-[10.5px] font-semibold text-[#475569]">
                  Live Action / Filmed
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {analysis.creative_format && (
              <div className="rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-3 py-2">
                <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#64748B]">
                  Format
                </p>
                <p className="mt-0.5 truncate text-[12.5px] font-semibold text-[#0F172A]">
                  {analysis.creative_format}
                </p>
              </div>
            )}
            {analysis.funnel_stage && (
              <div className="rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-3 py-2">
                <p className="flex items-center gap-1 text-[10.5px] font-medium uppercase tracking-wider text-[#64748B]">
                  <GitBranch className="h-3 w-3" />
                  Funnel
                </p>
                <p className="mt-0.5 truncate text-[12.5px] font-semibold text-[#0F172A]">
                  {formatFunnelStageLabel(analysis.funnel_stage)}
                </p>
              </div>
            )}
            {analysis.awareness_level && (
              <div className="rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-3 py-2">
                <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#64748B]">
                  Awareness
                </p>
                <p className="mt-0.5 truncate text-[12.5px] font-semibold text-[#0F172A]">
                  {analysis.awareness_level}
                </p>
              </div>
            )}
          </div>

          {analysis.scene_description && (
            <div className="rounded-xl border border-[#F1F5F9] bg-[#FAFBFD] px-3 py-2.5">
              <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                Hvad sker der i annoncen
              </p>
              <p className="text-[12px] leading-relaxed text-[#334155]">
                {analysis.scene_description}
              </p>
            </div>
          )}

          {visualTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag className="h-3 w-3 shrink-0 text-[#94A3B8]" />
              {visualTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-[#E6E9F0] bg-[#FAFBFD] px-2 py-0.5 text-[11px] font-medium text-[#475569]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main AI Analysis Radar + Content Style Card */}
      <div className="rounded-2xl border border-[#ECEFF5] bg-white p-4">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#0027eb]" />
          <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
            AI Analysis
          </h3>
        </div>

        {/* 6-Axis Psychological Driver Radar */}
        <RadarChart scores={analysis.scores} />

        {/* Content Style Row */}
        {analysis.content_style && (
          <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-[#F1F5F9] pt-3.5">
            <span className="shrink-0 text-[12.5px] font-medium text-[#64748B]">
              Content Style
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate rounded-lg border border-[#E6E9F0] bg-[#FAFBFD] px-2.5 py-1 text-[12px] font-semibold text-[#0F172A]">
              <Layers className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
              <span className="truncate">{analysis.content_style}</span>
            </span>
          </div>
        )}
      </div>

      {/* Creative Target Card */}
      {targetText && (
        <div className="overflow-hidden rounded-2xl border border-[#EAECEF] bg-[#F8FAFC]">
          <div className="flex items-center gap-2 px-3.5 py-2.5">
            <Target className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
            <h4 className="font-display text-[12.5px] font-semibold text-[#0F172A]">
              Creative Target
            </h4>
          </div>
          <div className="border-t border-[#EAECEF] bg-white px-3.5 py-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[12.5px] leading-relaxed text-[#334155]">
                {visibleTargetText}
              </p>
              {isLongTarget && (
                <button
                  type="button"
                  data-no-glass="true"
                  onClick={() => setTargetExpanded((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-semibold text-[#0027eb] hover:underline"
                >
                  {targetExpanded ? (
                    <>
                      Skjul
                      <ChevronUp className="h-3 w-3" />
                    </>
                  ) : (
                    <>
                      Se mere
                      <ChevronDown className="h-3 w-3" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Persona Card */}
      {analysis.persona && (
        <div className="overflow-hidden rounded-2xl border border-[#EAECEF] bg-[#F8FAFC]">
          <div className="flex items-center gap-2 px-3.5 py-2.5">
            <User className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
            <h4 className="font-display text-[12.5px] font-semibold text-[#0F172A]">
              Persona
            </h4>
          </div>
          <div className="space-y-2 border-t border-[#EAECEF] bg-white px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
              <span className="text-[#64748B]">
                Age:{" "}
                <strong className="font-mono-num font-semibold text-[#0F172A]">
                  {analysis.persona.age_range || "—"}
                </strong>
              </span>
              <span className="text-[#64748B]">
                Gender:{" "}
                <strong className="font-semibold text-[#0F172A]">
                  {analysis.persona.gender || "All"}
                </strong>
              </span>
            </div>
            {analysis.persona.summary && (
              <p className="text-[12px] leading-relaxed text-[#475569]">
                {analysis.persona.summary}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Visual Hook & Key Takeaways */}
      {(analysis.visual_hook || analysis.hook_type || takeaways.length > 0) && (
        <div className="space-y-3 rounded-2xl border border-[#ECEFF5] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Eye className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
              <h4 className="font-display text-[13px] font-bold text-[#0F172A]">
                Visual Hook & Takeaways
              </h4>
            </div>
            {analysis.hook_type && (
              <span className="inline-flex items-center rounded-md bg-[#0027eb]/[0.08] px-2 py-0.5 text-[10.5px] font-semibold text-[#0027eb]">
                {analysis.hook_type}
              </span>
            )}
          </div>

          {analysis.visual_hook && (
            <p className="rounded-xl border border-[#F1F5F9] bg-[#FAFBFD] px-3 py-2 text-[12px] leading-relaxed text-[#334155]">
              {analysis.visual_hook}
            </p>
          )}

          {takeaways.length > 0 && (
            <ul className="space-y-2">
              {takeaways.map((point, idx) => (
                <li
                  key={`${idx}-${point.slice(0, 24)}`}
                  className="flex items-start gap-2.5 text-[12px] leading-relaxed text-[#334155]"
                >
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#0027eb]/[0.08] font-mono-num text-[10px] font-semibold text-[#0027eb]">
                    {idx + 1}
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          )}

          {(analysis.model || analysis.analyzed_at) && (
            <div className="flex items-center justify-between border-t border-[#F1F5F9] pt-2.5 text-[10.5px] text-[#94A3B8]">
              <span className="truncate font-mono-num">
                {analysis.model || "Gemini"}
              </span>
              {analysis.analyzed_at && (
                <span className="shrink-0 font-mono-num">
                  {formatAnalyzedDate(analysis.analyzed_at)}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
