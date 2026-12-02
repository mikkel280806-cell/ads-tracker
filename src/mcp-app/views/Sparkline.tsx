import React, { useId } from "react";

function normalizeSeries(values?: number[] | null): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  return values.map((v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0));
}

/**
 * Foreplay-style stepped monochrome sparkline for Brand Velocity table rows (Screenshot 3).
 */
export function StepSparkline({
  data,
  width = 88,
  height = 22,
}: {
  data?: number[] | null;
  width?: number;
  height?: number;
}) {
  const series = normalizeSeries(data);
  const padY = 2;
  const usableH = height - padY * 2;
  const maxVal = series.length > 0 ? Math.max(...series) : 0;

  // Graceful subtle baseline when sparkline is absent or all zero
  if (series.length < 2 || maxVal <= 0) {
    const y = height - padY - 1;
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="flk-spark-step"
        aria-hidden="true"
      >
        <line
          x1="0"
          y1={y}
          x2={width}
          y2={y}
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity="0.28"
        />
      </svg>
    );
  }

  const stepW = width / series.length;
  const points: string[] = [];

  for (let i = 0; i < series.length; i++) {
    const x1 = Number((i * stepW).toFixed(1));
    const x2 = Number(((i + 1) * stepW).toFixed(1));
    const ratio = series[i] / maxVal;
    const y = Number((height - padY - ratio * usableH).toFixed(1));
    points.push(`${x1},${y}`, `${x2},${y}`);
  }

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="flk-spark-step"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="miter"
        strokeLinecap="square"
        points={points.join(" ")}
      />
    </svg>
  );
}

/**
 * Smooth gradient-filled area sparkline for 3-up Brand Scaling Cards (Screenshot 4).
 */
export function AreaSparkline({
  data,
  tone = "emerald",
  height = 26,
}: {
  data?: number[] | null;
  tone?: "emerald" | "cobalt" | "neutral";
  height?: number;
}) {
  const gradId = useId();
  const series = normalizeSeries(data);
  const width = 180;
  const padTop = 3;
  const padBottom = 2;
  const usableH = height - padTop - padBottom;

  const strokeColor =
    tone === "emerald"
      ? "#10b981"
      : tone === "cobalt"
        ? "#0027eb"
        : "currentColor";

  const maxVal = series.length > 0 ? Math.max(...series) : 0;
  const minVal = series.length > 0 ? Math.min(...series) : 0;
  const span = Math.max(1, maxVal - minVal);

  // If no meaningful variation, draw a gentle calm baseline curve
  if (series.length < 2 || maxVal <= 0) {
    const y = height - padBottom - 3;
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
        <path
          d={`M 0,${y} L ${width},${y} L ${width},${height} L 0,${height} Z`}
          fill={`url(#${gradId})`}
        />
        <line
          x1="0"
          y1={y}
          x2={width}
          y2={y}
          stroke={strokeColor}
          strokeWidth="1.35"
          strokeOpacity="0.45"
        />
      </svg>
    );
  }

  const coords = series.map((v, i) => {
    const x = (i / (series.length - 1)) * width;
    const norm = maxVal === minVal ? 0.5 : (v - minVal) / span;
    const y = height - padBottom - 2 - norm * (usableH - 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  // Build smooth quadratic bezier path
  let linePath = `M ${coords[0].x},${coords[0].y}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = Number(((prev.x + curr.x) / 2).toFixed(1));
    linePath += ` Q ${prev.x},${prev.y} ${midX},${Number(((prev.y + curr.y) / 2).toFixed(1))}`;
  }
  const last = coords[coords.length - 1];
  linePath += ` T ${last.x},${last.y}`;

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
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
