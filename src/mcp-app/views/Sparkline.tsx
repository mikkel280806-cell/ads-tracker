import React, { useId } from "react";

function normalizeSeries(values?: number[] | null): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  return values.map((v) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0
  );
}

export function resolveSparklineTone(opts: {
  growthPct?: number | null;
  velocity30d?: number | null;
  sparkline?: number[] | null;
}): "emerald" | "cobalt" | "rose" {
  if (typeof opts.growthPct === "number" && opts.growthPct < -3) {
    return "rose";
  }
  if (
    (typeof opts.growthPct === "number" && opts.growthPct > 0) ||
    (typeof opts.velocity30d === "number" && opts.velocity30d > 0)
  ) {
    return "emerald";
  }
  const s = normalizeSeries(opts.sparkline);
  if (s.length >= 2 && s[s.length - 1] > s[0]) {
    return "emerald";
  }
  return "cobalt";
}

/**
 * Smooth gradient-filled area sparkline matching Image 4 & Flake's ShopsTableView.
 * Uses horizontal-tangent cubic bezier curves so curves stay silky without kinks.
 */
export function AreaSparkline({
  data,
  tone = "emerald",
  height = 38,
}: {
  data?: number[] | null;
  tone?: "emerald" | "cobalt" | "rose" | "neutral";
  height?: number;
}) {
  const gradId = useId();
  const series = normalizeSeries(data);
  const width = 200;
  const padTop = 5;
  const padBottom = 3;
  const usableH = height - padTop - padBottom;

  const strokeColor =
    tone === "emerald"
      ? "var(--flk-emerald)"
      : tone === "cobalt"
        ? "var(--flk-cobalt-text)"
        : tone === "rose"
          ? "var(--flk-rose)"
          : "var(--flk-text-sub)";

  const maxVal = series.length > 0 ? Math.max(...series) : 0;
  const minVal = series.length > 0 ? Math.min(...series) : 0;
  const span = maxVal - minVal;

  if (series.length < 2 || maxVal <= 0 || span <= 0) {
    const midY = Number((height - padBottom - usableH * 0.32).toFixed(1));
    const endY = Number((midY - 2).toFixed(1));
    const linePath = `M 0,${midY} C ${width * 0.35},${midY} ${width * 0.65},${endY} ${width},${endY}`;
    const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;
    return (
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="flk-spark-area"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.16" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.65"
          strokeOpacity="0.55"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  const coords = series.map((v, i) => {
    const x = (i / (series.length - 1)) * width;
    const norm = (v - minVal) / span;
    const y = height - padBottom - norm * usableH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  let linePath = `M ${coords[0].x},${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    linePath += ` C ${cx},${p0.y} ${cx},${p1.y} ${p1.x},${p1.y}`;
  }

  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;

  return (
    <svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="flk-spark-area"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
