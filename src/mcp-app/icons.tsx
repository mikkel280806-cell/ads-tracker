import React from "react";

type IconProps = { className?: string; size?: number };

const svgBase = (size = 15) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
});

export function FlakeLogoMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="6" fill="#0027eb" />
      <path
        d="M12 5v14M5.94 8.5l12.12 7M18.06 8.5l-12.12 7"
        stroke="#FFFFFF"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconStore({ className, size = 15 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M3 9l1.5-5h15L21 9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <path d="M5 12v8h14v-8" />
    </svg>
  );
}

export function IconRadar({ className, size = 15 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 12l5-5" />
    </svg>
  );
}

export function IconFolder({ className, size = 15 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

export function IconSearch({ className, size = 14 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

export function IconExternal({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M15 3h6v6" />
      <path d="M10 14L21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

export function IconBack({ className, size = 14 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M19 12H5" />
      <path d="M12 19l-7-7 7-7" />
    </svg>
  );
}

export function IconChevronLeft({ className, size = 14 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export function IconChevronRight({ className, size = 14 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

export function IconCopy({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconCheck({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export function IconPlus({ className, size = 14 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function IconMic({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <rect x="9" y="2" width="6" height="11" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0" />
      <path d="M12 17v5" />
    </svg>
  );
}

export function IconGlobe({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z" />
    </svg>
  );
}

export function IconBookmark({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
    </svg>
  );
}

export function IconAward({ className, size = 14 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <circle cx="12" cy="8" r="6" />
      <path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11" />
    </svg>
  );
}

export function IconSparkles({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
    </svg>
  );
}

export function IconTrash({ className, size = 13 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 14H6L5 6" />
    </svg>
  );
}
