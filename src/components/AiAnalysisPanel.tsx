"use client";

import React, { useState } from "react";
import {
  Brain,
  ChevronDown,
  ChevronUp,
  Eye,
  KeyRound,
  Layers,
  RefreshCw,
  Sparkles,
  Target,
  User,
} from "lucide-react";
import type { Ad, AdAiAnalysis } from "@/lib/types";

interface AiAnalysisPanelProps {
  ad: Ad;
  onUpdateAd: (adId: string, patch: Partial<Ad>) => void;
}

type ScoreKey = keyof AdAiAnalysis["scores"];

interface AxisDef {
  key: ScoreKey;
  label: string;
  angleDeg: number;
}

// Clockwise from top (-90 deg):
// CURIOSITY (top), EMPOWERMENT (top-right), ACHIEVEMENT (bottom-right),
// FEAR (bottom), URGENCY (bottom-left), NURTURANCE (top-left)
const RADAR_AXES: AxisDef[] = [
  { key: "curiosity", label: "CURIOSITY", angleDeg: -90 },
  { key: "empowerment", label: "EMPOWERMENT", angleDeg: -30 },
  { key: "achievement", label: "ACHIEVEMENT", angleDeg: 30 },
  { key: "fear", label: "FEAR", angleDeg: 90 },
  { key: "urgency", label: "URGENCY", angleDeg: 150 },
  { key: "nurturance", label: "NURTURANCE", angleDeg: 210 },
];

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
  highlighted,
  onHover,
}: {
  axisKey: ScoreKey;
  label: string;
  score: number;
  highlighted: boolean;
  onHover: (key: ScoreKey | null) => void;
}) {
  const isStrong = score >= 65;
  return (
    <div
      onMouseEnter={() => onHover(axisKey)}
      onMouseLeave={() => onHover(null)}
      className="flex flex-col items-center gap-1 select-none"
    >
      <span
        className={`inline-flex min-w-[30px] items-center justify-center rounded-md px-1.5 py-0.5 font-mono-num text-[11px] font-semibold leading-none transition-colors ${
          highlighted
            ? "bg-[#0027eb] text-white"
            : isStrong
              ? "bg-[#0027eb]/[0.1] text-[#0027eb]"
              : "bg-[#0027eb]/[0.06] text-[#0027eb]/80"
        }`}
      >
        {score}
      </span>
      <span
        className={`text-center text-[10px] font-semibold tracking-[0.04em] uppercase transition-colors ${
          highlighted ? "text-[#0F172A]" : "text-[#64748B]"
        }`}
      >
        {label}
      </span>
    </div>
  );
}

function RadarChart({ scores }: { scores: AdAiAnalysis["scores"] }) {
  const [hoveredAxis, setHoveredAxis] = useState<ScoreKey | null>(null);

  const normalized = {
    curiosity: clampScore(scores.curiosity),
    empowerment: clampScore(scores.empowerment),
    achievement: clampScore(scores.achievement),
    fear: clampScore(scores.fear),
    urgency: clampScore(scores.urgency),
    nurturance: clampScore(scores.nurturance),
  };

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
          highlighted={hoveredAxis === "curiosity"}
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
            highlighted={hoveredAxis === "nurturance"}
            onHover={setHoveredAxis}
          />
          <ScoreBadge
            axisKey="urgency"
            label="URGENCY"
            score={normalized.urgency}
            highlighted={hoveredAxis === "urgency"}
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
            const active = hoveredAxis === axis.key;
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

          {/* Crisp Vertex Dots */}
          {RADAR_AXES.map((axis, idx) => {
            const pt = polarPoint(axis.angleDeg, dataRadii[idx]);
            const active = hoveredAxis === axis.key;
            return (
              <circle
                key={axis.key}
                cx={pt.x}
                cy={pt.y}
                r={active ? 4.25 : 3}
                fill="#0027eb"
                stroke="#FFFFFF"
                strokeWidth={1.5}
                onMouseEnter={() => setHoveredAxis(axis.key)}
                onMouseLeave={() => setHoveredAxis(null)}
                className="cursor-pointer transition-all"
              />
            );
          })}
        </svg>

        {/* Right Column: EMPOWERMENT (top-right) & ACHIEVEMENT (bottom-right) */}
        <div className="flex h-[156px] flex-col justify-between py-2.5 sm:h-[168px]">
          <ScoreBadge
            axisKey="empowerment"
            label="EMPOWERMENT"
            score={normalized.empowerment}
            highlighted={hoveredAxis === "empowerment"}
            onHover={setHoveredAxis}
          />
          <ScoreBadge
            axisKey="achievement"
            label="ACHIEVEMENT"
            score={normalized.achievement}
            highlighted={hoveredAxis === "achievement"}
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
          highlighted={hoveredAxis === "fear"}
          onHover={setHoveredAxis}
        />
      </div>
    </div>
  );
}

function AnalysisSkeleton() {
  return (
    <div className="space-y-3.5">
      <div className="rounded-2xl border border-[#ECEFF5] bg-white p-4">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-[#0F172A]" />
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

export function AiAnalysisPanel({ ad, onUpdateAd }: AiAnalysisPanelProps) {
  const [loading, setLoading] = useState(false);
  const [unconfiguredMsg, setUnconfiguredMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [targetExpanded, setTargetExpanded] = useState(false);

  const analysis = ad.ai_analysis;

  const runAnalysis = async (force = false) => {
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);
    setUnconfiguredMsg(null);

    const targetAdId = ad.id;
    try {
      const res = await fetch("/api/ai-analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adId: ad.id,
          ad,
          force,
        }),
      });
      const data = await res.json().catch(() => null);

      if (!data) {
        setErrorMsg("Kunne ikke læse svar fra AI-analyse endpoint.");
        return;
      }

      if (data.configured === false) {
        setUnconfiguredMsg(
          data.message ||
            "Tilføj GEMINI_API_KEY i .env.local eller Vercel Environment Variables for at køre live AI-analyse."
        );
        return;
      }

      if (data.ok && data.analysis) {
        onUpdateAd(targetAdId, {
          ai_analysis: data.analysis as AdAiAnalysis,
          ai_analyzed_at:
            data.analysis.analyzed_at || new Date().toISOString(),
        });
      } else {
        setErrorMsg(
          data.error ||
            data.message ||
            "AI-analysen kunne ikke gennemføres lige nu."
        );
      }
    } catch {
      setErrorMsg("Netværksfejl ved AI-analyse. Prøv igen om et øjeblik.");
    } finally {
      setLoading(false);
    }
  };

  // State 1: Initial loading (no cached analysis yet)
  if (loading && !analysis) {
    return <AnalysisSkeleton />;
  }

  // State 2: Unconfigured GEMINI_API_KEY (graceful non-crashing notice)
  if (unconfiguredMsg && !analysis) {
    return (
      <div className="rounded-2xl border border-[#EAECEF] bg-white p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#EAECEF] bg-[#F8FAFC] text-[#0F172A]">
            <KeyRound className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
              AI Analysis mangler Gemini API-nøgle
            </h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[#64748B]">
              {unconfiguredMsg}
            </p>
            <div className="mt-3 rounded-xl border border-[#EAECEF] bg-[#F8FAFC] px-3 py-2 font-mono-num text-[11px] text-[#334155]">
              GEMINI_API_KEY=AIza...
            </div>
            <div className="mt-3.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void runAnalysis(false)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E6E9F0] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#0F172A] transition-colors hover:border-[#CBD5E1] hover:bg-[#FAFBFD]"
              >
                <RefreshCw className="h-3.5 w-3.5 text-[#475569]" />
                Prøv igen
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // State 3: Not yet analyzed — clean inviting CTA card
  if (!analysis) {
    const previewOuter = polygonPoints(RADAR_AXES.map(() => 64));
    const previewInner = polygonPoints(RADAR_AXES.map(() => 36));
    const previewSample = polygonPoints([56, 48, 38, 22, 52, 32]);

    return (
      <div className="rounded-2xl border border-[#ECEFF5] bg-white p-5">
        <div className="flex items-center gap-2">
          <Brain className="h-4 w-4 text-[#0F172A]" />
          <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
            AI Analysis
          </h3>
        </div>

        <div className="my-5 flex flex-col items-center text-center">
          {/* Subtle wireframe hexagon preview */}
          <svg
            viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
            className="mb-3 h-[112px] w-[112px] opacity-80"
            aria-hidden="true"
          >
            <polygon
              points={previewOuter}
              fill="#FAFBFD"
              stroke="#E2E6EF"
              strokeWidth={1.25}
            />
            <polygon
              points={previewInner}
              fill="none"
              stroke="#ECEFF5"
              strokeWidth={1}
            />
            <polygon
              points={previewSample}
              fill="rgba(0, 39, 235, 0.08)"
              stroke="rgba(0, 39, 235, 0.35)"
              strokeWidth={1.5}
              strokeDasharray="3 3"
            />
          </svg>

          <p className="max-w-[280px] text-[13px] font-semibold text-[#0F172A]">
            Afkod creative, psykologi og målgruppe
          </p>
          <p className="mt-1 max-w-[290px] text-[12px] leading-relaxed text-[#64748B]">
            Analyserer 6 psykologiske drivere, Content Style, Creative Target,
            Persona og Visual Hook på få sekunder.
          </p>

          {errorMsg && (
            <p className="mt-3 w-full rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[11.5px] font-medium text-[#BE123C]">
              {errorMsg}
            </p>
          )}

          <button
            type="button"
            onClick={() => void runAnalysis(false)}
            disabled={loading}
            className="adtrack-btn-primary mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[12.5px] font-semibold text-white disabled:opacity-60"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Kør AI Analyse
          </button>
        </div>
      </div>
    );
  }

  // State 4: Cached or freshly completed Foreplay-grade AI Analysis
  const targetText = analysis.creative_target || "";
  const isLongTarget = targetText.length > 96;
  const visibleTargetText =
    isLongTarget && !targetExpanded
      ? `${targetText.slice(0, 96).trimEnd()}…`
      : targetText;

  const takeaways = Array.isArray(analysis.key_takeaways)
    ? analysis.key_takeaways.filter(Boolean).slice(0, 5)
    : [];

  return (
    <div className="space-y-3.5">
      {/* Main AI Analysis Radar + Content Style Card */}
      <div
        className={`rounded-2xl border border-[#ECEFF5] bg-white p-4 transition-opacity ${
          loading ? "opacity-70" : "opacity-100"
        }`}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-[#0F172A]" />
            <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
              AI Analysis
            </h3>
          </div>

          <button
            type="button"
            data-no-glass="true"
            disabled={loading}
            onClick={() => void runAnalysis(true)}
            title="Kør ny AI-analyse"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-[#64748B] transition-colors hover:bg-[#F5F7FA] hover:text-[#0F172A] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${loading ? "animate-spin text-[#0027eb]" : ""}`}
            />
            {loading ? "Analyserer..." : "Genanalyser"}
          </button>
        </div>

        {(errorMsg || unconfiguredMsg) && (
          <div className="mb-3 rounded-xl border border-[#EAECEF] bg-[#F8FAFC] px-3 py-2 text-[11.5px] text-[#475569]">
            {unconfiguredMsg || errorMsg}
          </div>
        )}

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
