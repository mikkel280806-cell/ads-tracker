"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { FollowBrandButton } from "./AdFilterControls";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Calendar,
  Check,
  Clock,
  Copy,
  DollarSign,
  ExternalLink,
  Film,
  Gift,
  Globe,
  Hash,
  Image as ImageIcon,
  Layers,
  LineChart,
  Link2,
  Package,
  Percent,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  TrendingDown,
  TrendingUp,
  Truck,
  Users,
  Zap,
} from "lucide-react";
import type { Ad, AdsTimelinePoint, Board, Brand, DiscoveredLandingPage, TrafficPoint } from "@/lib/types";
import { getTechMeta } from "@/lib/tech-catalog";
import { buildAdRankIndex } from "@/lib/ad-ranking";
import {
  analyzeShopOfferStrategy,
  estimateShopRevenueSummary,
  formatProductPriceDkk,
  summarizeAdsAudience,
  type OfferLeverId,
} from "@/lib/audience-insights";
import { dedupeAds, formatReach, getActiveDays, isDedicatedLandingPage } from "@/lib/url-parser";
import { AdCard } from "./AdCard";
import { MasonryGrid } from "./MasonryGrid";
import {
  FacebookColorIcon,
  InstagramColorIcon,
  MetaInfinityIcon,
  ShopifyBagIcon,
  TechBrandIcon,
  TikTokColorIcon,
  YouTubeColorIcon,
} from "./BrandIcons";

interface ShopAnalyticsViewProps {
  brand: Brand;
  ads: Ad[];
  boards: Board[];
  onBack: () => void;
  onOpenAd: (ad: Ad) => void;
  onToggleBoard: (adId: string, boardId: string) => void;
  onToggleBrandFolder: (brandId: string, boardId: string) => void;
  onUpdateBrand: (brandId: string, patch: Partial<Brand>, freshAds?: Ad[]) => void;
  onShareBrand?: (brand: Brand) => void;
}

type MainTab = "analytics" | "meta_ads" | "products";
type MetaSubTab = "library" | "creatives" | "copies" | "headlines" | "hooks" | "lp";
type LpKind = DiscoveredLandingPage["kind"];
type LpFilter = "all" | "with_ads" | LpKind;

function normalizeLpKey(rawUrlOrPath: string, brandWebsiteUrl?: string): string {
  const trimmed = (rawUrlOrPath || "").trim();
  if (!trimmed) return "/";
  let brandHost = "";
  if (brandWebsiteUrl) {
    try {
      brandHost = new URL(
        brandWebsiteUrl.startsWith("http") ? brandWebsiteUrl : `https://${brandWebsiteUrl}`
      ).hostname
        .toLowerCase()
        .replace(/^www\./, "");
    } catch {
      brandHost = "";
    }
  }
  try {
    const u = trimmed.startsWith("http")
      ? new URL(trimmed)
      : trimmed.includes(".") && !trimmed.startsWith("/")
        ? new URL(`https://${trimmed}`)
        : new URL(trimmed.startsWith("/") ? trimmed : `/${trimmed}`, "https://placeholder.local");
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = (u.pathname || "/").toLowerCase().replace(/\/+$/, "") || "/";
    if (host !== "placeholder.local" && brandHost && host !== brandHost) {
      return pathname === "/" ? host : `${host}${pathname}`;
    }
    return pathname;
  } catch {
    return trimmed.toLowerCase().split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  }
}

function inferLpKind(path: string, url: string): LpKind {
  const s = `${path} ${url}`.toLowerCase();
  if (/(^|[/.?_-])(quiz|sleep-quiz|assessment|diagnos|finder|survey|match-finder)([/.?_-]|$)/.test(s)) {
    return "Quiz";
  }
  if (/(listicle|list-\d|list_|\d+-reasons|\d+-things|\d+-ways|reasons-why|reasons-to|top-\d+)/.test(s)) {
    return "Listicle";
  }
  if (/(^|[/_-])(adv|advertorial)([/_-]|$)|-adv-|-adv\d|adv-|_adv|whiplash|game-changer|beddingconsultant|doctor|chiro|secret|exposed|truth-about|story-|review-/.test(s)) {
    return "Advertorial";
  }
  return "Offer / LP";
}

function formatProductPrice(rawPrice?: string, rawCurrency?: string): string {
  return formatProductPriceDkk(rawPrice, rawCurrency);
}

function formatShortDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatMonthYear(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const months = d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const years = Math.max(
    1,
    Math.round((Date.UTC(2026, 10, 21) - d.getTime()) / (1000 * 60 * 60 * 24 * 365))
  );
  return `${months} (${years}y)`;
}

function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return "";
  let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx},${p0.y.toFixed(1)} ${cx},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

function InteractiveAreaChart({
  points,
  color,
  gradientId,
  valuePrefix = "",
  formatVal,
  fillHeight = false,
}: {
  points: { label: string; value: number }[];
  color: string;
  gradientId: string;
  valuePrefix?: string;
  formatVal: (v: number) => string;
  fillHeight?: boolean;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({
    width: 560,
    height: fillHeight ? 340 : 205,
  });
  const [revealed, setRevealed] = useState(false);

  const pointsSignature = useMemo(
    () => points.map((p) => `${p.label}:${p.value}`).join("|"),
    [points]
  );

  // Trigger silky left-to-right line draw + dot pop-in on open and range change
  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setRevealed(true);
      return;
    }
    setRevealed(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setRevealed(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [pointsSignature]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      setContainerSize((prev) => {
        const w = nextW > 0 ? nextW : prev.width;
        const h = fillHeight && nextH > 0 ? nextH : prev.height;
        if (w === prev.width && h === prev.height) return prev;
        return { width: w, height: h };
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fillHeight]);

  if (points.length < 2) {
    return (
      <div
        className={`flex items-center justify-center text-xs text-[#94A3B8] ${
          fillHeight ? "min-h-[260px] flex-1" : "h-[200px]"
        }`}
      >
        Ingen historiske datapunkter endnu
      </div>
    );
  }

  const w = Math.max(280, containerSize.width);
  const h = fillHeight ? Math.max(240, containerSize.height) : 205;
  const padL = 36;
  const padR = 10;
  const padT = 18;
  const padB = 24;

  const maxVal = Math.max(...points.map((p) => p.value), 1) * 1.15;

  const coords = points.map((p, i) => {
    const x = padL + (i / (points.length - 1)) * (w - padL - padR);
    const y = h - padB - (p.value / maxVal) * (h - padT - padB);
    return { x, y, ...p };
  });

  const linePath = buildSmoothPath(coords);
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)},${h - padB} L ${coords[0].x.toFixed(1)},${h - padB} Z`;
  const clipId = `${gradientId}-reveal-clip`;

  const gridLines = (fillHeight ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.33, 0.66, 1]).map(
    (r) => ({
      y: h - padB - r * (h - padT - padB),
      val: Math.round(maxVal * r),
    })
  );

  const activePt = hoveredIdx !== null ? coords[hoveredIdx] : null;
  const hitBand = Math.max(24, (w - padL - padR) / Math.max(points.length - 1, 1));

  return (
    <div
      ref={containerRef}
      className={`relative w-full select-none ${
        fillHeight ? "min-h-[260px] flex-1" : ""
      }`}
    >
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className={
          fillHeight
            ? "absolute inset-0 block h-full w-full overflow-visible"
            : "block h-[205px] w-full overflow-visible"
        }
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.24" />
            <stop offset="65%" stopColor={color} stopOpacity="0.06" />
            <stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </linearGradient>
          <clipPath id={clipId}>
            <rect
              x={padL - 6}
              y={0}
              width={revealed ? w - padL + 20 : 0}
              height={h}
              style={{
                transition: revealed
                  ? "width 760ms cubic-bezier(0.22, 1, 0.36, 1)"
                  : "none",
              }}
            />
          </clipPath>
        </defs>

        {/* Subtle horizontal dashed grid */}
        {gridLines.map((g, i) => (
          <g key={i}>
            <line
              x1={padL}
              x2={w - padR}
              y1={g.y}
              y2={g.y}
              stroke="#EFF2F6"
              strokeDasharray={i === 0 ? undefined : "3 3"}
              strokeWidth="1"
            />
            <text
              x={padL - 8}
              y={g.y + 3}
              textAnchor="end"
              className="fill-[#94A3B8] font-mono text-[9.5px]"
            >
              {formatVal(g.val)}
            </text>
          </g>
        ))}

        {/* Animated Area + Smooth Line Reveal */}
        <g clipPath={`url(#${clipId})`}>
          <path
            d={areaPath}
            fill={`url(#${gradientId})`}
            style={{
              opacity: revealed ? 1 : 0,
              transition: revealed ? "opacity 620ms ease-out 90ms" : "none",
            }}
          />
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Hover vertical crosshair */}
        {activePt && (
          <line
            x1={activePt.x}
            x2={activePt.x}
            y1={padT - 4}
            y2={h - padB}
            stroke={color}
            strokeOpacity="0.35"
            strokeDasharray="3 3"
            strokeWidth="1.2"
          />
        )}

        {/* Data points & X-axis labels */}
        {coords.map((c, idx) => {
          const isActive = hoveredIdx === idx;
          const dotDelay = Math.round(
            120 + (idx / Math.max(1, coords.length - 1)) * 480
          );
          return (
            <g
              key={`${c.label}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => setHoveredIdx(idx)}
              onTouchStart={() => setHoveredIdx(idx)}
              className="cursor-pointer"
            >
              {/* Invisible generous hit target */}
              <rect
                x={c.x - hitBand / 2}
                y={padT - 10}
                width={hitBand}
                height={h - padT}
                fill="transparent"
              />
              <circle
                cx={c.x}
                cy={c.y}
                r={isActive ? 5 : 3.2}
                fill="#FFFFFF"
                stroke={color}
                strokeWidth={isActive ? 2.6 : 2}
                style={{
                  transformBox: "fill-box",
                  transformOrigin: "center",
                  opacity: revealed ? 1 : 0,
                  transform: revealed ? "scale(1)" : "scale(0.25)",
                  transition: revealed
                    ? `opacity 220ms ease-out ${dotDelay}ms, transform 320ms cubic-bezier(0.34, 1.45, 0.64, 1) ${dotDelay}ms`
                    : "none",
                }}
              />
              <text
                x={c.x}
                y={h - 6}
                textAnchor="middle"
                className={`text-[10px] ${
                  isActive ? "fill-[#0F172A] font-semibold" : "fill-[#94A3B8]"
                }`}
              >
                {c.label}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Crisp Floating Tooltip Card (Exact Trendtrack style!) */}
      {activePt && (
        <div
          className="pointer-events-none absolute top-2 z-20 -translate-x-1/2 rounded-xl border border-[#E2E6EF] bg-white px-3 py-1.5 shadow-[0_10px_24px_rgba(15,23,42,0.12)]"
          style={{
            left: `${Math.min(82, Math.max(18, (activePt.x / w) * 100))}%`,
          }}
        >
          <p className="text-[10px] font-medium text-[#64748B]">{activePt.label}</p>
          <p className="mt-0.5 flex items-center gap-1.5 font-mono-num text-xs font-bold text-[#0F172A]">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: color }}
            />
            {valuePrefix}
            {activePt.value.toLocaleString("en-US")}
          </p>
        </div>
      )}
    </div>
  );
}

interface MediaMixRow {
  key: string;
  count: number;
  pct: number;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
}

function MediaMixPieChart({
  rows,
  totalCount,
  compact = false,
}: {
  rows: MediaMixRow[];
  totalCount: number;
  compact?: boolean;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const activeRows = rows.filter((r) => r.count > 0);
  const sumCount = Math.max(
    1,
    activeRows.reduce((s, r) => s + r.count, 0)
  );

  const size = compact ? 132 : 156;
  const strokeWidth = compact ? 22 : 26;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulativeFraction = 0;
  const segments = activeRows.map((row) => {
    const fraction = row.count / sumCount;
    const dash = fraction * circumference;
    const offset = -cumulativeFraction * circumference;
    cumulativeFraction += fraction;
    return { ...row, dash, offset };
  });

  const hovered = hoveredKey
    ? activeRows.find((r) => r.key === hoveredKey) || null
    : null;

  if (totalCount === 0 || activeRows.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center text-xs text-[#94A3B8]">
        Ingen annoncer analyseret endnu
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      {/* Donut / Pie SVG */}
      <div
        className="relative shrink-0"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 overflow-visible"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#F1F5F9"
            strokeWidth={strokeWidth}
          />
          {segments.map((seg) => {
            const isHovered = hoveredKey === seg.key;
            const dimmed = hoveredKey !== null && !isHovered;
            return (
              <circle
                key={seg.key}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? strokeWidth + 4 : strokeWidth}
                strokeDasharray={`${Math.max(0, seg.dash - (segments.length > 1 ? 2 : 0))} ${circumference}`}
                strokeDashoffset={seg.offset}
                strokeLinecap="butt"
                onMouseEnter={() => setHoveredKey(seg.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() =>
                  setHoveredKey((prev) => (prev === seg.key ? null : seg.key))
                }
                className="cursor-pointer transition-all duration-200"
                style={{ opacity: dimmed ? 0.35 : 1 }}
              />
            );
          })}
        </svg>

        {/* Center Label */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          {hovered ? (
            <>
              <span className="font-display text-[17px] font-bold leading-none text-[#0F172A]">
                {hovered.pct}%
              </span>
              <span className="mt-1 text-[10.5px] font-semibold text-[#64748B]">
                {hovered.key}
              </span>
            </>
          ) : (
            <>
              <span className="font-display text-[18px] font-bold leading-none text-[#0F172A]">
                {totalCount.toLocaleString("en-US")}
              </span>
              <span className="mt-1 text-[10.5px] font-medium text-[#94A3B8]">
                ads
              </span>
            </>
          )}
        </div>
      </div>

      {/* Interactive Legend */}
      <div className="w-full min-w-0 flex-1 space-y-1.5">
        {rows.map((row) => {
          const isHovered = hoveredKey === row.key;
          return (
            <button
              key={row.key}
              type="button"
              onMouseEnter={() => row.count > 0 && setHoveredKey(row.key)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() =>
                row.count > 0 &&
                setHoveredKey((prev) => (prev === row.key ? null : row.key))
              }
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition-colors ${
                isHovered
                  ? "border-[#CBD5E1] bg-white shadow-2xs"
                  : "border-[#EFF2F6] bg-[#FAFBFD] hover:border-[#DCE1EC]"
              } ${row.count === 0 ? "opacity-50" : ""}`}
            >
              <span className="flex min-w-0 items-center gap-2 font-medium text-[#0F172A]">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: row.color }}
                />
                <span className="truncate">{row.key}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2 font-mono-num">
                <span className="font-bold text-[#0F172A]">{row.count}</span>
                <span className="w-8 text-right text-[11px] text-[#64748B]">
                  {row.pct}%
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ShopAnalyticsView({
  brand,
  ads,
  boards,
  onBack,
  onOpenAd,
  onToggleBoard,
  onToggleBrandFolder,
  onUpdateBrand: _onUpdateBrand,
  onShareBrand,
}: ShopAnalyticsViewProps) {
  void _onUpdateBrand;
  const [mainTab, setMainTab] = useState<MainTab>("analytics");
  const [metaSubTab, setMetaSubTab] = useState<MetaSubTab>("library");
  const [metaSort, setMetaSort] = useState<"top" | "reach" | "longest" | "duplicated">("top");
  const [creativeFormat, setCreativeFormat] = useState<"all" | "video" | "image" | "carousel">("all");
  const [hookCategoryFilter, setHookCategoryFilter] = useState<string>("all");
  const [logoFailed, setLogoFailed] = useState(false);

  const [trafficRange, setTrafficRange] = useState<"3M" | "6M" | "ALL">("ALL");
  const [adsRange, setAdsRange] = useState<"3M" | "6M" | "ALL">("ALL");
  const [productSort, setProductSort] = useState<"best" | "latest">("best");
  const [techTab, setTechTab] = useState<"pixels" | "apps">("pixels");
  const [productSearch, setProductSearch] = useState("");
  const [lpKindFilter, setLpKindFilter] = useState<LpFilter>("all");
  const [lpSearch, setLpSearch] = useState("");

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tabTransitioning, setTabTransitioning] = useState(false);

  const switchMainTab = (next: MainTab) => {
    if (next === mainTab) return;
    setTabTransitioning(true);
    setMainTab(next);
    setTimeout(() => setTabTransitioning(false), 160);
  };

  const brandAds = useMemo(
    () => dedupeAds(ads.filter((a) => a.brand_id === brand.id)),
    [ads, brand.id]
  );

  const domain = brand.website_url
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");

  const topProducts = useMemo(
    () =>
      (brand.top_products || []).filter((p) => {
        if (!p.price) return false;
        const normalized = p.price.replace(/[^0-9.,]/g, "").replace(",", ".");
        const num = parseFloat(normalized);
        return Number.isFinite(num) && num > 0;
      }),
    [brand.top_products]
  );
  const latestProducts = useMemo(
    () =>
      brand.latest_products && brand.latest_products.length > 0
        ? brand.latest_products
        : topProducts,
    [brand.latest_products, topProducts]
  );
  const shownProducts = productSort === "best" ? topProducts : latestProducts;

  const pixels = brand.pixels || [];
  const shopifyApps = brand.shopify_apps || [];
  const savedInFolders = (brand.folder_ids || []).length > 0;

  // Estimate Monthly Revenue from Monthly Visits × Est. CVR (~2%) × Firecrawl/review-weighted Est. AOV
  const revenueEstimate = useMemo(
    () => estimateShopRevenueSummary(brand, brandAds),
    [brand, brandAds]
  );

  // Aggregated Real Meta Audience & Reach intelligence across all of this shop's scraped ads
  const shopAudience = useMemo(
    () => summarizeAdsAudience(brandAds),
    [brandAds]
  );

  // Live DTC Offer Strategy intelligence (discounts, bundles, free gifts, subscriptions, trials, funnels)
  const offerStrategy = useMemo(
    () => analyzeShopOfferStrategy(brand, brandAds),
    [brand, brandAds]
  );

  const platformMix = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ad of brandAds) {
      for (const p of ad.platforms || []) {
        counts.set(p, (counts.get(p) || 0) + 1);
      }
    }
    const total = Math.max(1, brandAds.length);
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        pct: Math.round((count / total) * 100),
      }));
  }, [brandAds]);

  // Compute Media Mix (Videos, Images, DCO, Carousel)
  const mediaMix = useMemo(() => {
    const counts = { VIDEO: 0, IMAGE: 0, DCO: 0, CAROUSEL: 0 };
    for (const ad of brandAds) {
      if (ad.display_format === "DCO") counts.DCO++;
      else if (ad.media_type === "video") counts.VIDEO++;
      else if (ad.media_type === "carousel") counts.CAROUSEL++;
      else counts.IMAGE++;
    }
    const total = Math.max(1, brandAds.length);
    return [
      { key: "Videos", count: counts.VIDEO, pct: Math.round((counts.VIDEO / total) * 100), icon: Film, color: "#0027eb" },
      { key: "Images", count: counts.IMAGE, pct: Math.round((counts.IMAGE / total) * 100), icon: ImageIcon, color: "#16A34A" },
      { key: "DCO", count: counts.DCO, pct: Math.round((counts.DCO / total) * 100), icon: Zap, color: "#0EA5E9" },
      { key: "Carousel", count: counts.CAROUSEL, pct: Math.round((counts.CAROUSEL / total) * 100), icon: Layers, color: "#D97706" },
    ];
  }, [brandAds]);

  // Compute Top Landing Pages merged across scraped ads + Shopify sitemap discovery
  const landingPages = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        path: string;
        url: string;
        title?: string;
        kind: LpKind;
        count: number;
        ads: Ad[];
        lastmod?: string;
        fromSitemap: boolean;
      }
    >();

    for (const ad of brandAds) {
      if (!ad.landing_page_url) continue;
      if (!isDedicatedLandingPage(ad.landing_page_path, ad.landing_page_url)) continue;
      const key = normalizeLpKey(ad.landing_page_url, brand.website_url);
      const displayPath = key.startsWith("/") ? (ad.landing_page_path || key) : key;
      const existing = map.get(key);
      if (existing) {
        existing.count++;
        existing.ads.push(ad);
      } else {
        map.set(key, {
          key,
          path: displayPath,
          url: ad.landing_page_url,
          kind: inferLpKind(displayPath, ad.landing_page_url),
          count: 1,
          ads: [ad],
          fromSitemap: false,
        });
      }
    }

    for (const dlp of brand.discovered_landing_pages || []) {
      const key = normalizeLpKey(dlp.url || dlp.path, brand.website_url);
      const existing = map.get(key);
      if (existing) {
        existing.kind = dlp.kind || existing.kind;
        if (dlp.title && !existing.title) existing.title = dlp.title;
        if (dlp.lastmod && !existing.lastmod) existing.lastmod = dlp.lastmod;
        existing.fromSitemap = true;
      } else {
        map.set(key, {
          key,
          path: dlp.path || key,
          url: dlp.url,
          title: dlp.title,
          kind: dlp.kind || inferLpKind(dlp.path || key, dlp.url),
          count: 0,
          ads: [],
          lastmod: dlp.lastmod,
          fromSitemap: true,
        });
      }
    }

    const kindRank: Record<LpKind, number> = {
      Advertorial: 0,
      Listicle: 1,
      Quiz: 2,
      "Offer / LP": 3,
    };

    const total = Math.max(1, brandAds.length);
    return Array.from(map.values())
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (kindRank[a.kind] !== kindRank[b.kind]) {
          return kindRank[a.kind] - kindRank[b.kind];
        }
        if ((b.lastmod || "") !== (a.lastmod || "")) {
          return (b.lastmod || "").localeCompare(a.lastmod || "");
        }
        return a.path.localeCompare(b.path);
      })
      .map((entry) => ({
        ...entry,
        pct: entry.count > 0 ? Math.max(1, Math.round((entry.count / total) * 100)) : 0,
      }));
  }, [brandAds, brand.discovered_landing_pages, brand.website_url]);

  const lpCounts = useMemo(() => {
    const counts = {
      all: landingPages.length,
      with_ads: 0,
      Advertorial: 0,
      Listicle: 0,
      Quiz: 0,
      "Offer / LP": 0,
    };
    for (const lp of landingPages) {
      if (lp.count > 0) counts.with_ads++;
      counts[lp.kind]++;
    }
    return counts;
  }, [landingPages]);

  const filteredLandingPages = useMemo(() => {
    const q = lpSearch.trim().toLowerCase();
    return landingPages.filter((lp) => {
      if (lpKindFilter === "with_ads" && lp.count === 0) return false;
      if (lpKindFilter !== "all" && lpKindFilter !== "with_ads" && lp.kind !== lpKindFilter) {
        return false;
      }
      if (!q) return true;
      return (
        lp.path.toLowerCase().includes(q) ||
        lp.url.toLowerCase().includes(q) ||
        (lp.title || "").toLowerCase().includes(q) ||
        lp.kind.toLowerCase().includes(q)
      );
    });
  }, [landingPages, lpKindFilter, lpSearch]);

  // Deduplicated Ad Copies
  const uniqueCopies = useMemo(() => {
    const map = new Map<
      string,
      { text: string; count: number; maxDays: number; ad: Ad }
    >();
    for (const ad of brandAds) {
      const text = (ad.primary_text || "").trim();
      if (text.length < 10) continue;
      const key = text.slice(0, 180).toLowerCase();
      const days = getActiveDays(ad.started_running_at);
      const ex = map.get(key);
      if (ex) {
        ex.count += ad.duplicated_count || 1;
        if (days > ex.maxDays) {
          ex.maxDays = days;
          ex.ad = ad;
        }
      } else {
        map.set(key, {
          text,
          count: ad.duplicated_count || 1,
          maxDays: days,
          ad,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || b.maxDays - a.maxDays
    );
  }, [brandAds]);

  // Deduplicated Headlines
  const uniqueHeadlines = useMemo(() => {
    const map = new Map<
      string,
      { headline: string; cta: string; count: number; maxDays: number; ad: Ad }
    >();
    for (const ad of brandAds) {
      const hl = (ad.headline || "").trim();
      if (!hl) continue;
      const key = hl.toLowerCase();
      const days = getActiveDays(ad.started_running_at);
      const ex = map.get(key);
      if (ex) {
        ex.count += ad.duplicated_count || 1;
        ex.maxDays = Math.max(ex.maxDays, days);
      } else {
        map.set(key, {
          headline: hl,
          cta: ad.cta_text || "Shop now",
          count: ad.duplicated_count || 1,
          maxDays: days,
          ad,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [brandAds]);

  // Extracted Spoken Video Hooks (ONLY first ~3 seconds of real video transcription)
  const uniqueHooks = useMemo(() => {
    const map = new Map<
      string,
      {
        hook: string;
        category: string;
        count: number;
        maxDays: number;
        ad: Ad;
      }
    >();
    const trimToThreeSeconds = (raw: string): string => {
      const cleaned = raw.replace(/\s+/g, " ").trim();
      if (!cleaned) return "";
      const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0]?.trim() || cleaned;
      if (firstSentence.length >= 12 && firstSentence.length <= 105) {
        return firstSentence;
      }
      const words = cleaned.split(" ");
      if (words.length <= 13) return cleaned;
      return `${words.slice(0, 12).join(" ").replace(/[,;:\-]+$/, "")}…`;
    };

    for (const ad of brandAds) {
      if (!ad.ai_transcript || ad.ai_transcript.trim().length < 6) continue;
      const hook = trimToThreeSeconds(ad.ai_hook_verbal || ad.ai_transcript);
      if (hook.length < 6) continue;
      const key = hook.toLowerCase();
      const days = getActiveDays(ad.started_running_at);
      const ex = map.get(key);
      if (ex) {
        ex.count += ad.duplicated_count || 1;
        ex.maxDays = Math.max(ex.maxDays, days);
      } else {
        map.set(key, {
          hook,
          category: ad.hook_category || "Spoken Hook",
          count: ad.duplicated_count || 1,
          maxDays: days,
          ad,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.maxDays - a.maxDays || b.count - a.count
    );
  }, [brandAds]);

  const hookCategories = useMemo(
    () => Array.from(new Set(uniqueHooks.map((h) => h.category))),
    [uniqueHooks]
  );

  // Intelligent Brand-Relative Ad Rank Index (consistent with Explore & Ad Detail Sheet)
  const brandRankIndex = useMemo(
    () => buildAdRankIndex(brandAds, [brand]),
    [brandAds, brand]
  );

  // Sorted Meta Ads for Ad Library tab
  const sortedMetaAds = useMemo(() => {
    return [...brandAds].sort((a, b) => {
      if (metaSort === "reach") {
        const diff = (b.eu_reach || 0) - (a.eu_reach || 0);
        if (diff !== 0) return diff;
      }
      if (metaSort === "longest") {
        return getActiveDays(b.started_running_at) - getActiveDays(a.started_running_at);
      }
      if (metaSort === "duplicated") {
        return (b.duplicated_count || 1) - (a.duplicated_count || 1);
      }
      const rankA = brandRankIndex.get(a.id)?.brandRank ?? 9999;
      const rankB = brandRankIndex.get(b.id)?.brandRank ?? 9999;
      return rankA - rankB;
    });
  }, [brandAds, brandRankIndex, metaSort]);

  const filteredCreatives = useMemo(() => {
    if (creativeFormat === "all") return sortedMetaAds;
    return sortedMetaAds.filter((a) => {
      const isRealCarousel =
        a.media_type === "carousel" &&
        Array.isArray(a.carousel_cards) &&
        a.carousel_cards.length >= 2;
      if (creativeFormat === "carousel") return isRealCarousel;
      if (creativeFormat === "video") return a.media_type === "video" && !isRealCarousel;
      if (creativeFormat === "image")
        return a.media_type !== "video" && !isRealCarousel;
      return true;
    });
  }, [sortedMetaAds, creativeFormat]);

  // Slice chart points by range
  const trafficPoints = useMemo(() => {
    const raw: TrafficPoint[] = brand.traffic_history || [];
    const sliced =
      trafficRange === "3M" ? raw.slice(-3) : trafficRange === "6M" ? raw.slice(-6) : raw;
    return sliced.map((p) => ({ label: p.label, value: p.visits }));
  }, [brand.traffic_history, trafficRange]);

  const adsTimelinePoints = useMemo(() => {
    const raw: AdsTimelinePoint[] = brand.ads_timeline || [];
    const sliced =
      adsRange === "3M" ? raw.slice(-3) : adsRange === "6M" ? raw.slice(-6) : raw;
    return sliced.map((p) => ({ label: p.label, value: p.count }));
  }, [brand.ads_timeline, adsRange]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  };

  const marketFlag =
    brand.country_code === "FR"
      ? "🇫🇷"
      : brand.market === "DK"
        ? "🇩🇰"
        : brand.market === "EU"
          ? "🇪🇺"
          : "🇺🇸";

  return (
    <div className="animate-view-in space-y-5">
      {/* =====================================================================
          TRENDTRACK SHOP HEADER + METADATA STRIP
         ===================================================================== */}
      <div className="space-y-3.5 border-b border-[#E6E9F0] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Tilbage til Shops"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E6EF] bg-white text-[#475569] shadow-xs transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl border border-[#E2E6EF] bg-white shadow-xs">
              {brand.logo_url && !brand.logo_url.startsWith("data:,") && !logoFailed ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={brand.logo_url}
                  alt={brand.name}
                  onError={() => setLogoFailed(true)}
                  className="h-full w-full object-contain p-1"
                />
              ) : (
                <span className="font-display text-sm font-bold text-[#334155]">
                  {brand.avatar_initials}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-[21px] font-bold tracking-[-0.03em] text-[#0F172A]">
                {brand.name}
              </h1>

              <FollowBrandButton brandId={brand.id} size="sm" />

              {brand.is_shopify && (
                <span
                  title="Shopify Store"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DCFCE7] bg-[#F0FDF4] px-2 py-0.5 text-[11px] font-semibold text-[#15803D]"
                >
                  <ShopifyBagIcon className="h-3.5 w-3.5" />
                  Shopify
                </span>
              )}

              <button
                type="button"
                onClick={() => copyText("domain", brand.website_url)}
                title="Kopiér URL"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E6EF] bg-white text-[#64748B] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A]"
              >
                {copiedKey === "domain" ? (
                  <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {onShareBrand && (
              <button
                type="button"
                onClick={() => onShareBrand(brand)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E6EF] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#CBD5E1] hover:bg-[#F8FAFC]"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            )}
            {brand.meta_ad_library_url && (
              <a
                href={brand.meta_ad_library_url}
                target="_blank"
                rel="noreferrer"
                className="adtrack-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white transition-all"
              >
                Meta Ad Library
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>

        {/* METADATA STRIP (Single swipeable strip on iPhone, wrapped on desktop) */}
        <div className="no-scrollbar flex flex-nowrap items-center gap-x-4 gap-y-2 overflow-x-auto rounded-xl border border-[#EDF0F6] bg-white px-3.5 py-2 text-[12px] text-[#475569] sm:flex-wrap lg:bg-[#FAFBFD]">
          <a
            href={brand.website_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[#0F172A] hover:underline"
          >
            <Globe className="h-3.5 w-3.5 text-[#64748B]" />
            {domain}
            <ExternalLink className="h-3 w-3 text-[#94A3B8]" />
          </a>

          {brand.myshopify_domain && (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-mono-num text-[11.5px] text-[#64748B]">
              <ShopifyBagIcon className="h-3.5 w-3.5" />
              {brand.myshopify_domain}
            </span>
          )}

          {brand.founded_date && (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[#475569]">
              <Calendar className="h-3.5 w-3.5 text-[#94A3B8]" />
              {formatMonthYear(brand.founded_date)}
            </span>
          )}

          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-[#0F172A]">
            <span>{brand.country_code || brand.market}</span>
            <span>{marketFlag}</span>
          </span>

          {brand.language && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[#475569]">
              {brand.language}
            </span>
          )}

          {brand.currency && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#F7F8FB] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#334155] ring-1 ring-[#E6E9F0]">
              {brand.currency}
            </span>
          )}

          <span className="inline-flex shrink-0 items-center gap-1 text-[#475569]">
            <Tag className="h-3.5 w-3.5 text-[#94A3B8]" />
            {brand.category}
            {brand.sub_categories && brand.sub_categories.length > 0
              ? ` +${brand.sub_categories.length}`
              : ""}
          </span>

          {brand.shopify_theme && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#334155]">
              {brand.shopify_theme}
            </span>
          )}

          {/* Compact Socials Links right inside Metadata Strip */}
          {(brand.instagram_url || brand.tiktok_url || brand.youtube_url || brand.facebook_url) && (
            <div className="flex shrink-0 items-center gap-1.5 sm:ml-auto">
              {brand.instagram_url && (
                <a
                  href={brand.instagram_url}
                  target="_blank"
                  rel="noreferrer"
                  title="Instagram"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E6E9F0] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0F172A] transition-colors hover:border-[#CBD5E1]"
                >
                  <InstagramColorIcon className="h-3.5 w-3.5" />
                  {brand.ig_followers ? formatReach(brand.ig_followers) : "IG"}
                </a>
              )}
              {brand.tiktok_url && (
                <a
                  href={brand.tiktok_url}
                  target="_blank"
                  rel="noreferrer"
                  title="TikTok"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E6E9F0] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0F172A] transition-colors hover:border-[#CBD5E1]"
                >
                  <TikTokColorIcon className="h-3.5 w-3.5" />
                  TikTok
                </a>
              )}
              {brand.facebook_url && (
                <a
                  href={brand.facebook_url}
                  target="_blank"
                  rel="noreferrer"
                  title="Facebook"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E6E9F0] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0F172A] transition-colors hover:border-[#CBD5E1]"
                >
                  <FacebookColorIcon className="h-3.5 w-3.5" />
                  {brand.fb_likes ? formatReach(brand.fb_likes) : "FB"}
                </a>
              )}
              {brand.youtube_url && (
                <a
                  href={brand.youtube_url}
                  target="_blank"
                  rel="noreferrer"
                  title="YouTube"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E6E9F0] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0F172A] transition-colors hover:border-[#CBD5E1]"
                >
                  <YouTubeColorIcon className="h-3.5 w-3.5" />
                  YT
                </a>
              )}
            </div>
          )}
        </div>

        {/* PRIMARY SHOP TABS (Clean iOS 3-col bar on mobile, inline on desktop) */}
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#E6E9F0] bg-[#EFEFF4] p-1 sm:flex sm:w-fit sm:items-center sm:border-0 sm:bg-transparent sm:p-0 sm:pt-1">
          {[
            {
              id: "analytics" as MainTab,
              short: "Analytics",
              label: "Shop Analytics",
              icon: <LineChart className="h-3.5 w-3.5 sm:h-4 sm:w-4" />,
              badge: null,
            },
            {
              id: "meta_ads" as MainTab,
              short: "Ads",
              label: "Meta Ads",
              icon: <MetaInfinityIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />,
              badge: (
                <span className="inline-flex items-center rounded-full bg-black/[0.06] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#475569] sm:bg-[#F1F5F9] sm:px-2 sm:text-[11px]">
                  {(brand.active_ads_count ?? brandAds.length).toLocaleString("en-US")}
                </span>
              ),
            },
            {
              id: "products" as MainTab,
              short: "Prod.",
              label: "Products",
              icon: <Package className="h-3.5 w-3.5 sm:h-4 sm:w-4" />,
              badge: (
                <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#475569] sm:bg-[#F1F5F9] sm:px-2 sm:text-[11px]">
                  {brand.products_count ?? topProducts.length}
                </span>
              ),
            },
          ].map((tabItem) => {
            const active = mainTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => switchMainTab(tabItem.id)}
                className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 font-display text-[12px] font-semibold transition-all sm:rounded-xl sm:px-3.5 sm:text-[13px] ${
                  active
                    ? "bg-white text-[#0F172A] shadow-xs sm:bg-[#F1F5F9] sm:text-[#0F172A] sm:ring-1 sm:ring-[#E2E8F0]"
                    : "text-[#64748B] hover:text-[#0F172A] sm:hover:bg-[#F7F8FB]"
                }`}
              >
                {tabItem.icon}
                <span className="sm:hidden">{tabItem.short}</span>
                <span className="hidden sm:inline">{tabItem.label}</span>
                {tabItem.badge}
              </button>
            );
          })}
        </div>
      </div>

      {/* UNIFIED TAB SKELETON TRANSITION */}
      {tabTransitioning && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="skeleton-shimmer h-24 rounded-2xl" />
            <div className="skeleton-shimmer h-24 rounded-2xl" />
            <div className="skeleton-shimmer h-24 rounded-2xl" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="skeleton-shimmer aspect-[4/5] rounded-2xl" />
            <div className="skeleton-shimmer aspect-[4/5] rounded-2xl" />
            <div className="skeleton-shimmer aspect-[4/5] rounded-2xl" />
            <div className="skeleton-shimmer aspect-[4/5] rounded-2xl" />
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 1: SHOP ANALYTICS (EXACT TRENDTRACK DASHBOARD)
         ===================================================================== */}
      {!tabTransitioning && mainTab === "analytics" && (
        <div className="animate-view-in space-y-5">
          {/* TOP 4 BALANCED KPI CARDS — Monthly Visits · Est. Monthly Revenue · Live Meta Ads · Trustpilot */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            {/* 1. Monthly Visits (RapidAPI SimilarTech — no Est. tag, larger growth badge) */}
            <div className="adtrack-kpi-card flex flex-col justify-between gap-3.5 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                  <Users className="h-3.5 w-3.5 text-[#64748B]" />
                  Monthly Visits
                </span>
                {typeof brand.traffic_growth_pct === "number" && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono-num text-[13px] font-bold leading-none ${
                      brand.traffic_growth_pct >= 0
                        ? "bg-[#ECFDF3] text-[#15803D]"
                        : "bg-[#FFF1F2] text-[#E11D48]"
                    }`}
                  >
                    {brand.traffic_growth_pct >= 0 ? (
                      <TrendingUp className="h-3.5 w-3.5" />
                    ) : (
                      <TrendingDown className="h-3.5 w-3.5" />
                    )}
                    {brand.traffic_growth_pct >= 0 ? "+" : ""}
                    {brand.traffic_growth_pct}%
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-2">
                <span className="font-display text-[34px] font-bold leading-none tracking-[-0.03em] text-[#0F172A]">
                  {formatReach(brand.monthly_visits)}
                </span>
                <span className="text-[12px] font-medium text-[#94A3B8]">
                  / md
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#EFF2F6] pt-2.5 text-[11.5px] text-[#64748B]">
                <span className="truncate font-medium text-[#475569]">
                  {brand.visitor_countries && brand.visitor_countries.length > 0
                    ? brand.visitor_countries
                        .slice(0, 3)
                        .map((c) => `${c.flag} ${c.pct}%`)
                        .join(" · ")
                    : "Websitetrafik"}
                </span>
              </div>
            </div>

            {/* 2. Est. Monthly Revenue (Review-weighted + Firecrawl bundle AOV, no Bundles badge) */}
            <div
              className="adtrack-kpi-card flex flex-col justify-between gap-3.5 rounded-2xl p-4"
              title={
                revenueEstimate.aovNote
                  ? `${revenueEstimate.aovNote} · ${formatReach(brand.monthly_visits)} visits × ${revenueEstimate.cvrPct}% CVR × ${revenueEstimate.formattedAov} AOV`
                  : `Est. omsætning = ${formatReach(brand.monthly_visits)} visits × ${revenueEstimate.cvrPct}% CVR × ${revenueEstimate.formattedAov} est. AOV`
              }
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                  <DollarSign className="h-3.5 w-3.5 text-[#64748B]" />
                  Est. Monthly Revenue
                </span>
                <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono-num text-[10.5px] font-semibold text-[#475569]">
                  ~{revenueEstimate.cvrPct.toFixed(1)}% CVR
                </span>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="font-display text-[34px] font-bold leading-none tracking-[-0.03em] text-[#0F172A]">
                  {revenueEstimate.formattedRevenue}
                </span>
                <span className="text-[12px] font-medium text-[#94A3B8]">
                  / md
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#EFF2F6] pt-2.5 text-[11.5px] text-[#64748B]">
                <span className="font-mono-num font-medium text-[#475569]">
                  Est. AOV {revenueEstimate.formattedAov}
                </span>
              </div>
            </div>

            {/* 3. Live Meta Ads (clean & larger — no media mix bar) */}
            <div className="adtrack-kpi-card flex flex-col justify-between gap-3.5 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                  <MetaInfinityIcon className="h-4 w-4" />
                  Live Meta Ads
                </span>
                <button
                  type="button"
                  onClick={() => switchMainTab("meta_ads")}
                  className="text-[11px] font-semibold text-[#475569] transition-colors hover:text-[#0F172A]"
                >
                  Open Ad Library →
                </button>
              </div>

              <div className="flex items-baseline gap-2.5">
                <span className="font-display text-[36px] font-bold leading-none tracking-[-0.03em] text-[#0F172A]">
                  {(brand.active_ads_count ?? brandAds.length).toLocaleString("en-US")}
                </span>
                <span className="text-[12px] font-medium text-[#94A3B8]">
                  aktive ads
                </span>
              </div>

              <div className="flex items-center justify-between border-t border-[#EFF2F6] pt-2.5 text-[11.5px] text-[#64748B]">
                <span className="font-mono-num font-medium text-[#475569]">
                  {brandAds.length.toLocaleString("en-US")} i Flake
                </span>
              </div>
            </div>

            {/* 4. Trustpilot Rating (larger score + stars, no progress bar or %, keeps review count) */}
            {(() => {
              const tpScore = brand.trustpilot_score;
              const tpReviews = brand.trustpilot_reviews;
              const tpUrl = `https://www.trustpilot.com/review/${domain}`;
              const tpColor =
                !tpScore
                  ? "#CBD5E1"
                  : tpScore >= 4.3
                    ? "#00B67A"
                    : tpScore >= 3.8
                      ? "#73CF11"
                      : tpScore >= 3.0
                        ? "#FFCE00"
                        : tpScore >= 2.0
                          ? "#FF8622"
                          : "#FF3722";
              const filledStars = tpScore ? Math.round(tpScore) : 0;
              return (
                <a
                  href={tpUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="adtrack-kpi-card group flex flex-col justify-between gap-3.5 rounded-2xl p-4 transition-colors hover:border-[#CBD5E1]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                      <Star
                        className="h-3.5 w-3.5"
                        style={{ color: "#00B67A", fill: "#00B67A" }}
                      />
                      Trustpilot
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#64748B] transition-colors group-hover:text-[#0F172A]">
                      Reviews
                      <ArrowUpRight className="h-3 w-3" />
                    </span>
                  </div>

                  {typeof tpScore === "number" ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-display text-[36px] font-bold leading-none tracking-[-0.03em] text-[#0F172A]">
                            {tpScore.toFixed(1)}
                          </span>
                          <span className="text-[13px] font-medium text-[#94A3B8]">
                            / 5
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((idx) => (
                            <span
                              key={idx}
                              className="flex h-5.5 w-5.5 items-center justify-center rounded-[4px]"
                              style={{
                                backgroundColor:
                                  idx <= filledStars ? tpColor : "#E2E8F0",
                              }}
                            >
                              <Star className="h-3.5 w-3.5 fill-white text-white" />
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#EFF2F6] pt-2.5 text-[11.5px] text-[#64748B]">
                        <span className="font-mono-num font-medium text-[#475569]">
                          {typeof tpReviews === "number" && tpReviews > 0
                            ? `${tpReviews.toLocaleString("en-US")} reviews`
                            : "TrustScore"}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="font-display text-[17px] font-semibold text-[#94A3B8]">
                        Ingen profil fundet
                      </span>
                      <div className="border-t border-[#EFF2F6] pt-2.5 text-[11.5px] text-[#94A3B8]">
                        Søg på Trustpilot →
                      </div>
                    </>
                  )}
                </a>
              );
            })()}
          </div>

          {/* 2-COLUMN INTERACTIVE CHARTS (Traffic Over Time + Live Ads Over Time) */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* Traffic Over Time */}
            <div className="adtrack-card rounded-2xl p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[15px] font-bold text-[#0F172A]">
                    Traffic Over Time
                  </h2>
                  <p className="text-[11.5px] text-[#64748B]">
                    Månedlige besøg over tid
                  </p>
                </div>
                <div className="inline-flex rounded-xl border border-[#E6E9F0] bg-[#F7F8FB] p-0.5 text-[11px] font-semibold">
                  {(["3M", "6M", "ALL"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setTrafficRange(r)}
                      className={`rounded-lg px-2.5 py-1 transition-all ${
                        trafficRange === r
                          ? "bg-white text-[#0F172A] shadow-xs"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <InteractiveAreaChart
                points={trafficPoints}
                color="#0027eb"
                gradientId="adtrackTrafficGrad"
                valuePrefix="Visitors: "
                formatVal={(v) => formatReach(v)}
              />

              {/* Visitor Countries Strip */}
              {brand.visitor_countries && brand.visitor_countries.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFF2F6] pt-3 text-xs">
                  <span className="font-medium text-[#64748B]">Visitor Countries</span>
                  <div className="flex flex-wrap items-center gap-3">
                    {brand.visitor_countries.map((c) => (
                      <span
                        key={c.code}
                        className="inline-flex items-center gap-1 font-mono-num text-[11.5px] font-semibold text-[#0F172A]"
                      >
                        <span>{c.flag}</span>
                        <span>{c.pct}%</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Live Ads Over Time */}
            <div className="adtrack-card rounded-2xl p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[15px] font-bold text-[#0F172A]">
                    Live Ads Over Time
                  </h2>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="font-mono-num text-sm font-bold text-[#0F172A]">
                      {(brand.active_ads_count ?? brandAds.length).toLocaleString("en-US")}
                    </span>
                    <span className="text-[11.5px] text-[#64748B]">
                      aktive Meta-annoncer
                    </span>
                  </div>
                </div>

                <div className="inline-flex rounded-xl border border-[#E6E9F0] bg-[#F7F8FB] p-0.5 text-[11px] font-semibold">
                  {(["3M", "6M", "ALL"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAdsRange(r)}
                      className={`rounded-lg px-2.5 py-1 transition-all ${
                        adsRange === r
                          ? "bg-white text-[#0F172A] shadow-xs"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <InteractiveAreaChart
                points={adsTimelinePoints}
                color="#16A34A"
                gradientId="adtrackAdsGrad"
                valuePrefix="Live Ads: "
                formatVal={(v) => formatReach(v)}
              />

              {/* Targeted Countries Strip */}
              {brand.targeted_countries && brand.targeted_countries.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFF2F6] pt-3 text-xs">
                  <span className="font-medium text-[#64748B]">Targeted Countries</span>
                  <div className="flex flex-wrap items-center gap-3">
                    {brand.targeted_countries.map((c) => (
                      <span
                        key={c.code}
                        className="inline-flex items-center gap-1 font-mono-num text-[11.5px] font-semibold text-[#0F172A]"
                      >
                        <span>{c.flag}</span>
                        <span>{c.pct}%</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* SMART MÅLGRUPPE & REAL META REACH CARD (Aggregated from scraped Meta Transparency breakdowns) */}
          {shopAudience.hasData && (
            <div className="adtrack-card rounded-2xl p-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#64748B]" />
                    <h2 className="font-display text-[15px] font-bold text-[#0F172A]">
                      Målgruppe &amp; Meta Reach
                    </h2>
                    {shopAudience.totalReach > 0 && (
                      <span className="rounded-lg bg-[#F1F5F9] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#334155]">
                        {formatReach(shopAudience.totalReach)} reach ({shopAudience.adsWithReach} ads)
                      </span>
                    )}
                  </div>
                  {shopAudience.headline && (
                    <p className="mt-1 text-[12.5px] font-medium text-[#475569]">
                      Primær målgruppe:{" "}
                      <span className="font-semibold text-[#0F172A]">
                        {shopAudience.headline}
                      </span>
                    </p>
                  )}
                </div>

                {platformMix.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {platformMix.slice(0, 5).map((p) => (
                      <span
                        key={p.name}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#ECEFF5] bg-[#FAFBFD] px-2 py-1 text-[11px] font-medium text-[#334155]"
                      >
                        <span>{p.name}</span>
                        <span className="font-mono-num text-[#64748B]">{p.pct}%</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left: Gender Split + Top Countries (5 cols) */}
                <div className="space-y-4 lg:col-span-5">
                  <div className="space-y-2 rounded-xl border border-[#EFF2F6] bg-[#FAFBFD] p-3.5">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                      Kønsfordeling
                    </p>
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
                        <span className="h-2 w-2 rounded-full bg-[#E5A9B8]" />
                        Kvinder{" "}
                        <strong className="font-mono-num text-[#0F172A]">
                          {shopAudience.femalePct}%
                        </strong>
                        {shopAudience.femaleReach > 0 && (
                          <span className="font-mono-num text-[11px] text-[#94A3B8]">
                            ({formatReach(shopAudience.femaleReach)})
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
                        <span className="h-2 w-2 rounded-full bg-[#93B4D8]" />
                        Mænd{" "}
                        <strong className="font-mono-num text-[#0F172A]">
                          {shopAudience.malePct}%
                        </strong>
                        {shopAudience.maleReach > 0 && (
                          <span className="font-mono-num text-[11px] text-[#94A3B8]">
                            ({formatReach(shopAudience.maleReach)})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                      {shopAudience.femalePct > 0 && (
                        <div
                          className="h-full bg-[#E5A9B8]"
                          style={{ width: `${shopAudience.femalePct}%` }}
                        />
                      )}
                      {shopAudience.malePct > 0 && (
                        <div
                          className="h-full bg-[#93B4D8]"
                          style={{ width: `${shopAudience.malePct}%` }}
                        />
                      )}
                    </div>
                  </div>

                  {shopAudience.countries.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                        Lande (Meta Reach)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {shopAudience.countries.slice(0, 8).map((c) => (
                          <span
                            key={c.code}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEFF5] bg-white px-2.5 py-1 font-mono-num text-[11.5px] text-[#334155]"
                          >
                            <span>{c.flag}</span>
                            <span className="font-semibold text-[#0F172A]">{c.name}</span>
                            {c.pct > 0 && (
                              <span className="text-[#64748B]">
                                {c.pct}%
                                {c.reach > 0 ? ` · ${formatReach(c.reach)}` : ""}
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: Age Distribution Bars (7 cols) */}
                {shopAudience.hasBreakdown && (
                  <div className="space-y-2 rounded-xl border border-[#EFF2F6] bg-[#FAFBFD] p-3.5 lg:col-span-7">
                    <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                      <span>Aldersfordeling</span>
                      {shopAudience.peakAgeRange && (
                        <span className="normal-case tracking-normal text-[#0027eb]">
                          Største segment: {shopAudience.peakAgeRange} år
                        </span>
                      )}
                    </div>
                    <div className="space-y-2 pt-0.5">
                      {shopAudience.ageBands.map((band) => {
                        const isPeak =
                          band.ageRange === shopAudience.peakAgeRange && band.total > 0;
                        return (
                          <div
                            key={band.ageRange}
                            className="grid grid-cols-[48px_1fr_84px] items-center gap-2.5 text-xs"
                          >
                            <span
                              className={`font-mono-num ${
                                isPeak
                                  ? "font-bold text-[#0F172A]"
                                  : "font-medium text-[#64748B]"
                              }`}
                            >
                              {band.ageRange}
                            </span>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E8ECF3]">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${Math.max(band.total > 0 ? 3 : 0, band.pct)}%`,
                                  backgroundColor: isPeak ? "#0027eb" : "#CBD5E1",
                                }}
                              />
                            </div>
                            <span className="text-right font-mono-num text-[11.5px] text-[#475569]">
                              <strong
                                className={
                                  isPeak
                                    ? "text-[#0F172A]"
                                    : "font-semibold text-[#334155]"
                                }
                              >
                                {band.pct}%
                              </strong>
                              {band.total > 0 ? ` · ${formatReach(band.total)}` : ""}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2-COLUMN PRODUCTS + PIXELS / SHOPIFY APPS ROW (Exact Trendtrack Layout!) */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Products + Offer Strategi Card (7 cols — fills height cleanly with zero whitespace!) */}
            <div className="adtrack-card flex flex-col justify-between rounded-2xl p-5 xl:col-span-7">
              <div>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-[#64748B]">Products:</p>
                    <p className="font-display text-2xl font-bold leading-tight text-[#0F172A]">
                      {(brand.products_count ?? topProducts.length).toLocaleString("en-US")}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl border border-[#E6E9F0] bg-[#F7F8FB] p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setProductSort("best")}
                        className={`rounded-lg px-3 py-1.5 transition-all ${
                          productSort === "best"
                            ? "bg-white text-[#0F172A] shadow-xs"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        Best Seller
                      </button>
                      <button
                        type="button"
                        onClick={() => setProductSort("latest")}
                        className={`rounded-lg px-3 py-1.5 transition-all ${
                          productSort === "latest"
                            ? "bg-white text-[#0F172A] shadow-xs"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        Last published
                      </button>
                    </div>

                    {brand.website_url && (
                      <a
                        href={`${brand.website_url.replace(/\/+$/, "")}/collections/all?sort_by=${
                          productSort === "best" ? "best-selling" : "created-descending"
                        }`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E2E6EF] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#334155] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A]"
                      >
                        {productSort === "best" ? "Bestsellers" : "Nyeste"}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>

                {shownProducts.length === 0 ? (
                  <div className="flex h-44 items-center justify-center text-xs text-[#64748B]">
                    Ingen offentlige Shopify-produkter fundet på denne shop.
                  </div>
                ) : (
                  <div className="flex gap-3 overflow-x-auto pb-2">
                    {shownProducts.slice(0, 10).map((prod, idx) => (
                      <a
                        key={`${prod.title}-${idx}`}
                        href={prod.url || brand.website_url}
                        target="_blank"
                        rel="noreferrer"
                        className="group w-[144px] shrink-0 overflow-hidden rounded-xl border border-[#E6E9F0] bg-white transition-all hover:-translate-y-0.5 hover:border-[#0027eb]/40 hover:shadow-md"
                      >
                        <div className="relative aspect-square w-full overflow-hidden bg-[#F7F8FB]">
                          {prod.image_url ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={prod.image_url}
                              alt={prod.title}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[#94A3B8]">
                              <Package className="h-6 w-6" />
                            </div>
                          )}
                          <span className="absolute right-2 top-2 rounded-md bg-white/95 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#0F172A] shadow-xs">
                            #{idx + 1}
                          </span>
                        </div>
                        <div className="p-2.5">
                          <p className="truncate font-display text-[12px] font-semibold text-[#0F172A] group-hover:text-[#0027eb]">
                            {prod.title}
                          </p>
                          {prod.price && (
                            <p className="mt-0.5 font-mono-num text-[12px] font-bold text-[#0F172A]">
                              {formatProductPrice(prod.price, prod.currency || brand.currency)}
                            </p>
                          )}
                          {prod.created_at && (
                            <p className="mt-1 truncate text-[10px] text-[#94A3B8]">
                              Created: {formatShortDate(prod.created_at)}
                            </p>
                          )}
                        </div>
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* LIVE E-COM OFFER STRATEGI (fills bottom of card cleanly — shows exact offers tested in ads & storefront!) */}
              <div className="mt-4 border-t border-[#EFF2F6] pt-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Tag className="h-4 w-4 text-[#64748B]" />
                    <h3 className="font-display text-[14px] font-bold text-[#0F172A]">
                      Offer Strategi
                    </h3>
                    {offerStrategy.levers.length > 0 && (
                      <span className="rounded-lg bg-[#F1F5F9] px-2 py-0.5 font-mono-num text-[10.5px] font-semibold text-[#475569]">
                        {offerStrategy.levers.length} aktive greb
                      </span>
                    )}
                  </div>
                </div>

                {offerStrategy.levers.length === 0 ? (
                  <p className="rounded-xl border border-[#EFF2F6] bg-[#FAFBFD] px-3 py-2.5 text-xs text-[#64748B]">
                    Ingen tydelige rabat- eller bundle-offers fundet i de aktive annoncer (fokuserer primært på brand &amp; produktværdi).
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {offerStrategy.levers.map((lever) => {
                      const renderLeverIcon = (id: OfferLeverId) => {
                        const cls = "h-3.5 w-3.5 shrink-0 text-[#64748B]";
                        switch (id) {
                          case "discount":
                            return <Percent className={cls} />;
                          case "bundles":
                            return <Layers className={cls} />;
                          case "free_gift":
                            return <Gift className={cls} />;
                          case "subscription":
                            return <RefreshCw className={cls} />;
                          case "guarantee":
                            return <ShieldCheck className={cls} />;
                          case "shipping":
                            return <Truck className={cls} />;
                          case "urgency":
                            return <Clock className={cls} />;
                          case "funnel":
                            return <Zap className={cls} />;
                        }
                      };
                      const clickable = Boolean(lever.sampleAd);
                      return (
                        <button
                          key={lever.id}
                          type="button"
                          disabled={!clickable}
                          onClick={() => lever.sampleAd && onOpenAd(lever.sampleAd)}
                          title={
                            clickable
                              ? `Klik for at se eksempel-annonce der tester "${lever.label}"`
                              : lever.detail
                          }
                          className={`group flex flex-col justify-between gap-1.5 rounded-xl border border-[#EFF2F6] bg-[#FAFBFD] p-2.5 text-left transition-colors ${
                            clickable
                              ? "cursor-pointer hover:border-[#CBD5E1] hover:bg-white"
                              : "cursor-default"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-[#0F172A]">
                              {renderLeverIcon(lever.id)}
                              <span className="truncate">{lever.label}</span>
                            </span>
                            {lever.adCount > 0 ? (
                              <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#475569] ring-1 ring-[#E6E9F0]">
                                {lever.adCount} ads
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#64748B] ring-1 ring-[#E6E9F0]">
                                Shop
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-[#64748B]">
                            {lever.detail}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}

                {offerStrategy.testedClaims.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Testede offers:
                    </span>
                    {offerStrategy.testedClaims.map((claim, idx) => (
                      <button
                        key={`${claim.tag}-${idx}`}
                        type="button"
                        onClick={() => onOpenAd(claim.ad)}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#E6E9F0] bg-white px-2 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A]"
                      >
                        <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#475569]">
                          {claim.tag}
                        </span>
                        <span className="truncate max-w-[230px]">{claim.text}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Pixels | Shopify Apps Segmented Card (5 cols — EXACT Screenshot 19.50.29!) */}
            <div className="adtrack-card flex flex-col rounded-2xl p-5 xl:col-span-5">
              <div className="mb-4 grid grid-cols-2 rounded-xl border border-[#E6E9F0] bg-[#F5F7FA] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setTechTab("pixels")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition-all ${
                    techTab === "pixels"
                      ? "bg-white text-[#0F172A] shadow-xs"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  <span>Pixels</span>
                  <span className="rounded-md bg-[#F1F5F9] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#475569]">
                    {pixels.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setTechTab("apps")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition-all ${
                    techTab === "apps"
                      ? "bg-white text-[#0F172A] shadow-xs"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  <span>Shopify Apps</span>
                  <span className="rounded-md bg-[#F1F5F9] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#475569]">
                    {shopifyApps.length}
                  </span>
                </button>
              </div>

              <div className="grid max-h-[340px] flex-1 grid-cols-1 content-start gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2">
                {(techTab === "pixels" ? pixels : shopifyApps).length === 0 ? (
                  <div className="col-span-full flex h-36 items-center justify-center text-xs text-[#94A3B8]">
                    Ingen {techTab === "pixels" ? "pixels" : "Shopify apps"} detekteret i HTML
                  </div>
                ) : (
                  (techTab === "pixels" ? pixels : shopifyApps).map((tool) => {
                    const meta = getTechMeta(tool);
                    return (
                      <div
                        key={tool}
                        title={meta?.domain ? `${tool} (${meta.domain})` : tool}
                        className="flex items-center gap-2.5 rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-2.5 py-2 transition-colors hover:border-[#CFD7E8] hover:bg-white"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#EAEFF6] bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                          <TechBrandIcon name={tool} className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-semibold leading-tight text-[#0F172A]">
                            {tool}
                          </p>
                          {meta?.category && (
                            <p className="mt-0.5 truncate text-[10.5px] text-[#64748B]">
                              {meta.category}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* BOTTOM SECTION: LAST ADS */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <h2 className="font-display text-base font-bold text-[#0F172A]">
                  Last Ads
                </h2>
                <span className="inline-flex items-center rounded-xl border border-[#ECEFF5] bg-white px-2.5 py-0.5 font-mono-num text-[12px] font-semibold text-[#334155] shadow-[0_2px_8px_rgba(15,23,42,0.06)]">
                  {brandAds.length.toLocaleString("fr-FR")}
                </span>
              </div>
              <button
                type="button"
                onClick={() => switchMainTab("meta_ads")}
                className="inline-flex items-center gap-1 rounded-xl border border-[#E2E6EF] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A]"
              >
                See more
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {brandAds.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#64748B]">
                Ingen live Meta Ads hentet for denne shop endnu.
              </div>
            ) : (
              <MasonryGrid
                items={sortedMetaAds.slice(0, 8)}
                getKey={(ad) => ad.id}
                renderItem={(ad, idx) => (
                  <AdCard
                    ad={ad}
                    boards={boards}
                    rank={idx < 3 ? idx + 1 : undefined}
                    onOpen={onOpenAd}
                    onToggleBoard={onToggleBoard}
                  />
                )}
              />
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 2: META ADS DEEP DIVE
          Ad Library | Creatives | Ad Copies | Headlines | Hooks & Scripts | LP
         ===================================================================== */}
      {!tabTransitioning && mainTab === "meta_ads" && (
        <div className="animate-view-in space-y-5">
          {/* Sub-Navigation Bar */}
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-[#E6E9F0]">
            {[
              { id: "library" as MetaSubTab, label: "Ad Library", count: brandAds.length },
              { id: "creatives" as MetaSubTab, label: "Creatives", count: brandAds.length },
              { id: "copies" as MetaSubTab, label: "Ad Copies", count: uniqueCopies.length },
              { id: "headlines" as MetaSubTab, label: "Headlines", count: uniqueHeadlines.length },
              { id: "hooks" as MetaSubTab, label: "Hooks & Scripts", count: uniqueHooks.length },
              { id: "lp" as MetaSubTab, label: "LP", count: landingPages.length },
            ].map((st) => {
              const active = metaSubTab === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setMetaSubTab(st.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 font-display text-[13px] font-semibold transition-colors ${
                    active
                      ? "border-[#0F172A] text-[#0F172A]"
                      : "border-transparent text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  {st.label}
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono-num text-[10px] font-bold ${
                      active
                        ? "bg-[#0F172A] text-white"
                        : "bg-[#F1F5F9] text-[#64748B]"
                    }`}
                  >
                    {st.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* SUB-TAB 1: AD LIBRARY */}
          {metaSubTab === "library" && (
            <div className="space-y-5">
              {/* Top Insights Bento Row (Historic Chart + Media Mix + Top Landing Pages) */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="adtrack-card flex flex-col rounded-2xl p-5 xl:col-span-8">
                  <div className="mb-3 flex shrink-0 items-center justify-between">
                    <div>
                      <h2 className="font-display text-[15px] font-bold text-[#0F172A]">
                        Historic of Live Ads{" "}
                        <span className="font-mono-num text-[#475569]">
                          {formatReach(brand.active_ads_count ?? brandAds.length)}
                        </span>
                      </h2>
                      <p className="text-[11.5px] text-[#64748B]">
                        Udvikling i aktive Meta-annoncer for {brand.name}
                      </p>
                    </div>
                    <div className="inline-flex rounded-xl border border-[#E6E9F0] bg-[#F7F8FB] p-0.5 text-[11px] font-semibold">
                      {(["3M", "6M", "ALL"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setAdsRange(r)}
                          className={`rounded-lg px-2.5 py-1 ${
                            adsRange === r
                              ? "bg-white text-[#0F172A] shadow-xs"
                              : "text-[#64748B]"
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                  <InteractiveAreaChart
                    points={adsTimelinePoints}
                    color="#16A34A"
                    gradientId="adtrackHistoricAdsGrad"
                    valuePrefix="Active Ads: "
                    formatVal={(v) => formatReach(v)}
                    fillHeight
                  />
                  {(() => {
                    const countryList =
                      shopAudience.countries.length > 0
                        ? shopAudience.countries.slice(0, 6).map((c) => ({
                            code: c.code,
                            flag: c.flag,
                            pct: c.pct,
                          }))
                        : (brand.targeted_countries || []).slice(0, 6);
                    if (countryList.length === 0) return null;
                    return (
                      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#EFF2F6] pt-3 text-xs">
                        <span className="font-medium text-[#64748B]">
                          Targeted Countries
                        </span>
                        <div className="flex flex-wrap items-center gap-3">
                          {countryList.map((c) => (
                            <span
                              key={c.code}
                              className="inline-flex items-center gap-1 font-mono-num text-[11.5px] font-semibold text-[#0F172A]"
                            >
                              <span>{c.flag}</span>
                              {c.pct > 0 && <span>{c.pct}%</span>}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Right Stacked Cards: Ads - Media Mix & Top Landing Pages */}
                <div className="flex flex-col gap-4 xl:col-span-4">
                  {/* Ads - Media Mix (Pie Chart) */}
                  <div className="adtrack-card rounded-2xl p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="font-display text-[13.5px] font-bold text-[#0F172A]">
                        Ads - Media Mix
                      </h3>
                      <span className="inline-flex items-center rounded-xl border border-[#ECEFF5] bg-white px-2 py-0.5 font-mono-num text-[11.5px] font-semibold text-[#334155] shadow-[0_2px_8px_rgba(15,23,42,0.06)]">
                        {brandAds.length.toLocaleString("fr-FR")}
                      </span>
                    </div>
                    <MediaMixPieChart
                      rows={mediaMix}
                      totalCount={brandAds.length}
                      compact
                    />
                  </div>

                  {/* Top Landing Pages */}
                  <div className="adtrack-card flex-1 rounded-2xl p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="font-display text-[13.5px] font-bold text-[#0F172A]">
                        Top Landing Pages
                      </h3>
                      <button
                        type="button"
                        onClick={() => setMetaSubTab("lp")}
                        className="text-[11px] font-semibold text-[#475569] hover:text-[#0F172A]"
                      >
                        Alle ({landingPages.length}) ↗
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {landingPages.slice(0, 5).map((lp) => (
                        <a
                          key={lp.key}
                          href={lp.url}
                          target="_blank"
                          rel="noreferrer"
                          className="group flex items-center justify-between gap-2 rounded-xl border border-[#EFF2F6] bg-[#FAFBFD] px-3 py-2 text-xs transition-colors hover:border-[#CBD5E1] hover:bg-white"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <ShopifyBagIcon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate font-mono-num text-[11.5px] font-medium text-[#0F172A]">
                              {lp.path}
                            </span>
                          </span>
                          {lp.count > 0 ? (
                            <span className="flex shrink-0 items-center gap-2 font-mono-num text-[11px]">
                              <span className="font-bold text-[#0F172A]">
                                {lp.count}
                              </span>
                              <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                                {lp.pct}%
                              </span>
                            </span>
                          ) : (
                            <span className="shrink-0 rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                              {lp.kind}
                            </span>
                          )}
                        </a>
                      ))}
                      {landingPages.length === 0 && (
                        <p className="py-4 text-center text-xs text-[#94A3B8]">
                          Ingen landing pages fundet
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Ranked Sort Strip + Ad Grid */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex flex-wrap rounded-xl border border-[#E6E9F0] bg-[#F5F7FA] p-1 text-xs font-semibold">
                  {[
                    { id: "top" as const, label: "Top Performing" },
                    ...(shopAudience.totalReach > 0
                      ? [{ id: "reach" as const, label: "Highest Reach" }]
                      : []),
                    { id: "longest" as const, label: "Longest Active" },
                    { id: "duplicated" as const, label: "Most Duplicated" },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setMetaSort(s.id)}
                      className={`rounded-lg px-3 py-1.5 transition-all ${
                        metaSort === s.id
                          ? "bg-white text-[#0F172A] shadow-xs"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <span className="font-mono-num text-xs text-[#64748B]">
                  Viser {sortedMetaAds.length} live Meta-annoncer
                </span>
              </div>

              <MasonryGrid
                items={sortedMetaAds}
                getKey={(ad) => ad.id}
                renderItem={(ad, idx) => (
                  <AdCard
                    ad={ad}
                    boards={boards}
                    rank={idx < 3 ? idx + 1 : undefined}
                    onOpen={onOpenAd}
                    onToggleBoard={onToggleBoard}
                  />
                )}
              />
            </div>
          )}

          {/* SUB-TAB 2: CREATIVES */}
          {metaSubTab === "creatives" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {(["all", "video", "image", "carousel"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setCreativeFormat(fmt)}
                    className={`rounded-xl border px-3.5 py-1.5 text-xs font-semibold capitalize transition-all ${
                      creativeFormat === fmt
                        ? "border-[#0F172A] bg-[#0F172A] text-white"
                        : "border-[#E6E9F0] bg-white text-[#475569] hover:border-[#CBD5E1]"
                    }`}
                  >
                    {fmt === "all" ? `All Creatives (${brandAds.length})` : fmt}
                  </button>
                ))}
              </div>

              <MasonryGrid
                items={filteredCreatives}
                maxCols={5}
                getKey={(ad) => ad.id}
                renderItem={(ad) => (
                  <AdCard
                    ad={ad}
                    boards={boards}
                    compact
                    onOpen={onOpenAd}
                    onToggleBoard={onToggleBoard}
                  />
                )}
              />
            </div>
          )}

          {/* SUB-TAB 3: AD COPIES */}
          {metaSubTab === "copies" && (
            <div className="space-y-3">
              {uniqueCopies.map((item, idx) => (
                <div
                  key={idx}
                  className="adtrack-card flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-start"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono-num font-bold text-[#334155]">
                        #{idx + 1}
                      </span>
                      <span className="rounded-md bg-[#ECFDF3] px-2 py-0.5 font-mono-num font-semibold text-[#15803D]">
                        {item.maxDays}d live
                      </span>
                      <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono-num font-semibold text-[#475569]">
                        Used in {item.count} ad{item.count > 1 ? "s" : ""}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#1E293B]">
                      {item.text}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText(`copy-${idx}`, item.text)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE1EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:border-[#0027eb] hover:text-[#0027eb]"
                    >
                      {copiedKey === `copy-${idx}` ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                          Kopieret
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Kopiér copy
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAd(item.ad)}
                      className="rounded-xl bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0027eb]"
                    >
                      Se ad
                    </button>
                  </div>
                </div>
              ))}
              {uniqueCopies.length === 0 && (
                <p className="py-10 text-center text-xs text-[#94A3B8]">
                  Ingen ad copies fundet for dette brand endnu.
                </p>
              )}
            </div>
          )}

          {/* SUB-TAB 4: HEADLINES */}
          {metaSubTab === "headlines" && (
            <div className="adtrack-card overflow-hidden rounded-2xl">
              <div className="grid grid-cols-[1fr_auto_auto_auto] gap-4 border-b border-[#EFF2F6] bg-[#FAFBFD] px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                <span>Headline</span>
                <span>CTA</span>
                <span>Longevity / Ads</span>
                <span className="text-right">Action</span>
              </div>
              <div className="divide-y divide-[#F1F5F9]">
                {uniqueHeadlines.map((item, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 items-center gap-3 px-4 py-3 hover:bg-[#FAFBFD] sm:grid-cols-[1fr_auto_auto_auto]"
                  >
                    <div className="flex items-center gap-2.5">
                      <Hash className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                      <span className="font-display text-[13.5px] font-semibold text-[#0F172A]">
                        {item.headline}
                      </span>
                    </div>
                    <span className="w-fit rounded-lg border border-[#E6E9F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#334155]">
                      {item.cta}
                    </span>
                    <div className="flex items-center gap-2 font-mono-num text-[11.5px]">
                      <span className="rounded-md bg-[#ECFDF3] px-2 py-0.5 font-semibold text-[#15803D]">
                        {item.maxDays}d
                      </span>
                      <span className="text-[#64748B]">×{item.count}</span>
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyText(`hl-${idx}`, item.headline)}
                        className="rounded-lg border border-[#E2E6EF] bg-white p-1.5 text-[#475569] hover:border-[#0027eb] hover:text-[#0027eb]"
                        title="Kopiér headline"
                      >
                        {copiedKey === `hl-${idx}` ? (
                          <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenAd(item.ad)}
                        className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0027eb]"
                      >
                        Åbn
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SUB-TAB 5: HOOKS & SCRIPTS */}
          {metaSubTab === "hooks" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setHookCategoryFilter("all")}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
                    hookCategoryFilter === "all"
                      ? "border-[#0F172A] bg-[#0F172A] text-white"
                      : "border-[#E6E9F0] bg-white text-[#475569]"
                  }`}
                >
                  Alle hooks ({uniqueHooks.length})
                </button>
                {hookCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setHookCategoryFilter(cat)}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
                      hookCategoryFilter === cat
                        ? "border-[#0F172A] bg-[#0F172A] text-white"
                        : "border-[#E6E9F0] bg-white text-[#475569]"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {uniqueHooks
                  .filter(
                    (h) =>
                      hookCategoryFilter === "all" ||
                      h.category === hookCategoryFilter
                  )
                  .map((item, idx) => (
                    <div
                      key={idx}
                      className="adtrack-card-interactive flex flex-col justify-between gap-3 rounded-2xl p-4"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">
                            <Sparkles className="h-3 w-3 text-[#64748B]" />
                            {item.category}
                          </span>
                          <div className="flex items-center gap-1.5 font-mono-num text-[11px]">
                            <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-semibold text-[#334155]">
                              0–3s
                            </span>
                            <span className="rounded-md bg-[#ECFDF3] px-2 py-0.5 font-semibold text-[#15803D]">
                              {item.maxDays}d live
                            </span>
                          </div>
                        </div>

                        <p className="font-display text-[15px] font-semibold leading-snug text-[#0F172A]">
                          &ldquo;{item.hook}&rdquo;
                        </p>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#EFF2F6] pt-3">
                        <span className="truncate text-[11px] text-[#64748B]">
                          {item.ad.landing_page_path || "/"} · {item.ad.cta_text}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => copyText(`hook-${idx}`, item.hook)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#DCE1EC] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:border-[#0027eb] hover:text-[#0027eb]"
                          >
                            {copiedKey === `hook-${idx}` ? (
                              <Check className="h-3 w-3 text-[#16A34A]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Kopiér
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenAd(item.ad)}
                            className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0027eb]"
                          >
                            Inspect
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
              {uniqueHooks.length === 0 && (
                <p className="py-10 text-center text-xs text-[#94A3B8]">
                  Ingen transskriberede video-hooks for dette brand endnu.
                </p>
              )}
            </div>
          )}

          {/* SUB-TAB 6: LANDING PAGES (LP) */}
          {metaSubTab === "lp" && (
            <div className="space-y-4">
              {/* Filter & Search Bar */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    type="search"
                    value={lpSearch}
                    onChange={(e) => setLpSearch(e.target.value)}
                    placeholder="Søg landing page, advertorial, quiz..."
                    className="w-full rounded-xl border border-[#E2E6EF] bg-white py-2 pl-9 pr-3 text-xs text-[#0F172A] outline-none transition-colors focus:border-[#94A3B8]"
                  />
                </div>

                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0">
                  {(
                    [
                      { id: "all" as LpFilter, label: "Alle", count: lpCounts.all },
                      { id: "with_ads" as LpFilter, label: "Med ads", count: lpCounts.with_ads },
                      { id: "Advertorial" as LpFilter, label: "Advertorial", count: lpCounts.Advertorial },
                      { id: "Listicle" as LpFilter, label: "Listicle", count: lpCounts.Listicle },
                      { id: "Quiz" as LpFilter, label: "Quiz", count: lpCounts.Quiz },
                      { id: "Offer / LP" as LpFilter, label: "Offer / LP", count: lpCounts["Offer / LP"] },
                    ] as const
                  )
                    .filter((tab) => tab.id === "all" || tab.count > 0)
                    .map((tab) => {
                      const active = lpKindFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setLpKindFilter(tab.id)}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            active
                              ? "border-[#0F172A] bg-[#0F172A] text-white"
                              : "border-[#E6E9F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-mono-num text-[10px] font-bold ${
                              active
                                ? "bg-white/15 text-white"
                                : "bg-[#F1F5F9] text-[#64748B]"
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>

              {landingPages.length > lpCounts.with_ads && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-3.5 py-2 text-[11.5px] text-[#64748B]">
                  <span>
                    <strong className="font-semibold text-[#0F172A]">{lpCounts.with_ads}</strong> sider koblet til aktive Meta ads ·{" "}
                    <strong className="font-semibold text-[#0F172A]">{landingPages.length - lpCounts.with_ads}</strong> ekstra funnels fundet via Shopify sitemap
                  </span>
                  <span className="font-mono-num text-[11px] text-[#64748B]">
                    Viser {filteredLandingPages.length} af {landingPages.length}
                  </span>
                </div>
              )}

              <div className="space-y-3">
                {filteredLandingPages.map((lp) => (
                  <div
                    key={lp.key}
                    className="adtrack-card flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <ShopifyBagIcon className="h-4 w-4 shrink-0" />
                        <a
                          href={lp.url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-display text-[14.5px] font-bold text-[#0F172A] hover:text-[#0027eb]"
                        >
                          {lp.path}
                        </a>
                        <span className="rounded-full border border-[#E6E9F0] bg-[#F8FAFC] px-2 py-0.5 text-[10.5px] font-semibold text-[#334155]">
                          {lp.kind}
                        </span>
                        {lp.count > 0 ? (
                          <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#0F172A]">
                            {lp.count} ads ({lp.pct}%)
                          </span>
                        ) : (
                          <span className="rounded-full border border-[#E6E9F0] bg-white px-2 py-0.5 font-mono-num text-[10.5px] font-medium text-[#64748B]">
                            Sitemap · 0 ads
                          </span>
                        )}
                        {lp.lastmod && (
                          <span className="font-mono-num text-[10.5px] text-[#94A3B8]">
                            {lp.lastmod}
                          </span>
                        )}
                      </div>
                      <p className="truncate font-mono-num text-[11.5px] text-[#64748B]">
                        {lp.url}
                      </p>
                      {lp.count > 0 && (
                        <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-[#EFF2F6]">
                          <div
                            className="h-full rounded-full bg-[#0F172A]"
                            style={{ width: `${lp.pct}%` }}
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      {lp.ads.length > 0 && (
                        <div className="flex -space-x-2">
                          {lp.ads.slice(0, 3).map((ad) => (
                            <button
                              key={ad.id}
                              type="button"
                              onClick={() => onOpenAd(ad)}
                              className="h-10 w-10 overflow-hidden rounded-lg border-2 border-white bg-[#F3F5F9] shadow-xs"
                            >
                              {(ad.thumbnail_url || ad.fallback_image_url) && (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={ad.fallback_image_url || ad.thumbnail_url}
                                  alt=""
                                  className="h-full w-full object-cover"
                                />
                              )}
                            </button>
                          ))}
                        </div>
                      )}

                      <a
                        href={lp.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE1EC] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#0027eb] hover:text-[#0027eb]"
                      >
                        Åbn LP
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                ))}

                {filteredLandingPages.length === 0 && (
                  <p className="py-10 text-center text-xs text-[#94A3B8]">
                    Ingen landing pages matcher dit filter.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: FULL PRODUCTS CATALOG
         ===================================================================== */}
      {!tabTransitioning && mainTab === "products" && (
        <div className="animate-view-in space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
              <input
                type="search"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Søg produkter..."
                className="w-full rounded-xl border border-[#E2E6EF] bg-white py-2 pl-9 pr-3 text-xs text-[#0F172A] outline-none focus:border-[#94A3B8]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[#E6E9F0] bg-[#F5F7FA] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setProductSort("best")}
                  className={`rounded-lg px-3 py-1.5 ${
                    productSort === "best"
                      ? "bg-white text-[#0F172A] shadow-xs"
                      : "text-[#64748B]"
                  }`}
                >
                  Best Seller
                </button>
                <button
                  type="button"
                  onClick={() => setProductSort("latest")}
                  className={`rounded-lg px-3 py-1.5 ${
                    productSort === "latest"
                      ? "bg-white text-[#0F172A] shadow-xs"
                      : "text-[#64748B]"
                  }`}
                >
                  Last published
                </button>
              </div>

              {brand.website_url && (
                <a
                  href={`${brand.website_url.replace(/\/+$/, "")}/collections/all?sort_by=${
                    productSort === "best" ? "best-selling" : "created-descending"
                  }`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E2E6EF] bg-white px-3 py-2 text-xs font-semibold text-[#334155] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A]"
                >
                  Åbn {productSort === "best" ? "Bestsellers" : "Nyeste"}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shownProducts
              .filter((p) =>
                productSearch.trim()
                  ? p.title.toLowerCase().includes(productSearch.toLowerCase())
                  : true
              )
              .map((prod, idx) => (
                <a
                  key={`${prod.title}-${idx}`}
                  href={prod.url || brand.website_url}
                  target="_blank"
                  rel="noreferrer"
                  className="adtrack-card-interactive group overflow-hidden rounded-2xl"
                >
                  <div className="skeleton-shimmer relative aspect-square w-full overflow-hidden">
                    {prod.image_url ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={prod.image_url}
                        alt={prod.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#F7F8FB] text-[#94A3B8]">
                        <Package className="h-8 w-8" />
                      </div>
                    )}
                    <span className="absolute right-2.5 top-2.5 rounded-lg bg-white/95 px-2 py-0.5 font-mono-num text-[10.5px] font-bold text-[#0F172A] shadow-xs">
                      #{idx + 1}
                    </span>
                  </div>
                  <div className="p-3">
                    <p className="line-clamp-2 font-display text-[13px] font-semibold text-[#0F172A]">
                      {prod.title}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      {prod.price && (
                        <span className="font-mono-num text-xs font-bold text-[#0F172A]">
                          {formatProductPrice(prod.price, prod.currency || brand.currency)}
                        </span>
                      )}
                      {prod.created_at && (
                        <span className="text-[10px] text-[#94A3B8]">
                          {formatShortDate(prod.created_at)}
                        </span>
                      )}
                    </div>
                  </div>
                </a>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
