import React from "react";

type IconProps = { className?: string; size?: number };

const svgBase = (size = 14) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
});

export function IconExternal({ className, size = 12 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M15 3h6v6" />
      <path d="M10 14L21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

export function IconBack({ className, size = 13 }: IconProps) {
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

export function IconCopy({ className, size = 12 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconCheck({ className, size = 12 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export function IconMic({ className, size = 12 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <rect x="9" y="2" width="6" height="11" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0" />
      <path d="M12 17v5" />
    </svg>
  );
}

export function IconBookmark({ className, size = 12 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
    </svg>
  );
}

export function IconPlus({ className, size = 12 }: IconProps) {
  return (
    <svg {...svgBase(size)} className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function IconPlay({ className, size = 14 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.86-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z" />
    </svg>
  );
}

export function IconFlakeMark({ className, size = 13 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="20" height="20" rx="5" fill="#0027eb" />
      <path
        d="M10 4.2L11.4 8.6L15.8 10L11.4 11.4L10 15.8L8.6 11.4L4.2 10L8.6 8.6L10 4.2Z"
        fill="#ffffff"
      />
    </svg>
  );
}
