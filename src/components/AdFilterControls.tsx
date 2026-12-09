"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Clapperboard,
  Flame,
  Globe2,
  LayoutGrid,
  ListFilter,
  Plus,
  UserCheck,
  X,
} from "lucide-react";
import { toggleFollowBrand, useFollowedBrands } from "@/lib/followed-brands";
import type { Ad, Brand } from "@/lib/types";
import {
  ADVANCED_FILTER_KEYS,
  ALL_COUNTRY_CODES,
  AWARENESS_OPTIONS,
  CREATIVE_FORMAT_OPTIONS,
  DEFAULT_AD_FILTERS,
  MEDIA_OPTIONS,
  PLATFORM_OPTIONS,
  TIME_OPTIONS,
  countActiveFilters,
  countAdsByCountry,
  countryFlag,
  countryName,
  type AdFilters,
} from "@/lib/ad-filters";
import { SEASONAL_SALE_TAGS } from "@/lib/seasonal-sales";
import {
  FlakePopover,
  FlakeSelect,
  type FlakeSelectOption,
} from "@/components/ui/FlakeDropdown";

export type AdFiltersPatch = Partial<AdFilters>;

// ---------------------------------------------------------------------------
// Country dropdown: every country with its flag, the ones that have ads first
// ---------------------------------------------------------------------------

export function CountrySelect({
  value,
  onChange,
  ads,
  counts: countsProp,
  total,
  triggerClassName = "",
}: {
  value: string;
  onChange: (code: string) => void;
  /** Ads to count per country, or pass precomputed `counts` + `total`. */
  ads?: Ad[];
  counts?: Map<string, number>;
  total?: number;
  triggerClassName?: string;
}) {
  const counts = useMemo(
    () => countsProp || countAdsByCountry(ads || []),
    [countsProp, ads]
  );
  const totalCount = total ?? ads?.length ?? 0;

  const options = useMemo<FlakeSelectOption[]>(() => {
    const withAds = ALL_COUNTRY_CODES.filter((c) => (counts.get(c) || 0) > 0).sort(
      (a, b) => (counts.get(b) || 0) - (counts.get(a) || 0)
    );
    const withoutAds = ALL_COUNTRY_CODES.filter((c) => !counts.get(c))
      .map((code) => ({ code, name: countryName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name, "da"));
    const toOption = (code: string, dividerBefore = false): FlakeSelectOption => {
      const n = counts.get(code) || 0;
      return {
        value: code,
        label: countryName(code),
        icon: <span className="text-[15px] leading-none">{countryFlag(code)}</span>,
        meta: n > 0 ? n.toLocaleString("da-DK") : undefined,
        keywords: code,
        dividerBefore,
      };
    };
    return [
      {
        value: "all",
        label: "All countries",
        icon: <Globe2 className="h-4 w-4 text-[#64748B]" />,
        meta: totalCount.toLocaleString("da-DK"),
      },
      ...withAds.map((code, i) => toOption(code, i === 0)),
      ...withoutAds.map(({ code }, i) => toOption(code, i === 0)),
    ];
  }, [counts, totalCount]);

  return (
    <FlakeSelect
      ariaLabel="Country"
      value={value}
      onChange={onChange}
      options={options}
      icon={
        value === "all" ? (
          <Globe2 className="h-3.5 w-3.5 text-[#475569]" />
        ) : (
          <span className="text-[14px] leading-none">{countryFlag(value)}</span>
        )
      }
      triggerLabel={value === "all" ? "Country" : countryName(value)}
      variant="bordered"
      align="left"
      menuWidth={280}
      isActive={value !== "all"}
      searchable
      searchPlaceholder="Søg land…"
      triggerClassName={triggerClassName}
    />
  );
}

export function MediaSelect({
  value,
  onChange,
}: {
  value: AdFilters["media"];
  onChange: (value: AdFilters["media"]) => void;
}) {
  return (
    <FlakeSelect
      ariaLabel="Format"
      value={value}
      onChange={(v) => onChange(v as AdFilters["media"])}
      options={MEDIA_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
      icon={<Clapperboard className="h-3.5 w-3.5 text-[#475569]" />}
      variant="bordered"
      align="right"
      menuWidth={190}
      isActive={value !== "all"}
    />
  );
}

export function TimeSelect({
  value,
  onChange,
  icon,
}: {
  value: AdFilters["time"];
  onChange: (value: AdFilters["time"]) => void;
  icon?: React.ReactNode;
}) {
  return (
    <FlakeSelect
      ariaLabel="Tidsperiode"
      value={value}
      onChange={(v) => onChange(v as AdFilters["time"])}
      options={TIME_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
      icon={icon}
      variant="bordered"
      align="right"
      menuWidth={195}
      isActive={value !== "all"}
    />
  );
}

// ---------------------------------------------------------------------------
// "Filters" popover: everything that doesn't have its own dropdown, grouped
// ---------------------------------------------------------------------------

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
        {title}
      </p>
      {children}
    </section>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-no-glass="true"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
        active
          ? "border-[#0F172A] bg-[#0F172A] text-white"
          : "border-[#E6E9F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
      }`}
    >
      {children}
    </button>
  );
}

/** Single-select chip row; clicking the active chip clears it back to "all". */
function ChipRow<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ id: T; label: string }>;
  onChange: (value: T | "all") => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((opt) => (
        <Chip
          key={opt.id}
          active={value === opt.id}
          onClick={() => onChange(value === opt.id ? "all" : opt.id)}
        >
          {opt.label}
        </Chip>
      ))}
    </div>
  );
}

export function AdvancedFiltersButton({
  filters,
  onChange,
  resultCount,
  className = "",
}: {
  filters: AdFilters;
  onChange: (patch: AdFiltersPatch) => void;
  resultCount?: number | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const activeCount = countActiveFilters(filters);

  const resetAdvanced = () => {
    const patch: AdFiltersPatch = {};
    for (const key of ADVANCED_FILTER_KEYS) {
      (patch as Record<string, unknown>)[key] = DEFAULT_AD_FILTERS[key];
    }
    onChange(patch);
  };

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex w-full items-center justify-between gap-1.5 rounded-xl border bg-white px-3 py-2 text-[13px] font-medium transition-colors lg:w-auto lg:text-xs ${
          activeCount > 0 || open
            ? "border-[#CBD5E1] text-[#0F172A]"
            : "border-[#E6E9F0] text-[#334155] hover:border-[#CBD5E1]"
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <ListFilter className="h-3.5 w-3.5 text-[#475569]" />
          <span>Filters</span>
          {activeCount > 0 && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#0F172A] px-1 font-mono-num text-[10px] font-bold text-white">
              {activeCount}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#64748B] transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      <FlakePopover
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        align="right"
        width={360}
        maxHeight={540}
      >
        <div className="workspace-scroll min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
          <Section title="Creative">
            <p className="text-[11.5px] font-medium text-[#475569]">Creative format</p>
            <ChipRow
              value={filters.creativeFormat}
              options={CREATIVE_FORMAT_OPTIONS.map((f) => ({ id: f, label: f }))}
              onChange={(v) => onChange({ creativeFormat: v })}
            />
            <p className="pt-1 text-[11.5px] font-medium text-[#475569]">Funnel stage</p>
            <ChipRow
              value={filters.funnel}
              options={[
                { id: "TOF" as const, label: "Top (TOF)" },
                { id: "MOF" as const, label: "Mid (MOF)" },
                { id: "BOF" as const, label: "Bottom (BOF)" },
              ]}
              onChange={(v) => onChange({ funnel: v })}
            />
            <p className="pt-1 text-[11.5px] font-medium text-[#475569]">Awareness level</p>
            <ChipRow
              value={filters.awareness}
              options={AWARENESS_OPTIONS.map((a) => ({ id: a, label: a }))}
              onChange={(v) => onChange({ awareness: v })}
            />
            <p className="pt-1 text-[11.5px] font-medium text-[#475569]">Seasonal sales</p>
            <ChipRow
              value={filters.seasonal}
              options={[
                { id: "any", label: "Alle sales" },
                ...SEASONAL_SALE_TAGS.map((t) => ({ id: t as string, label: t as string })),
              ]}
              onChange={(v) => onChange({ seasonal: v })}
            />
          </Section>

          <Section title="Målgruppe">
            <p className="text-[11.5px] font-medium text-[#475569]">Køn</p>
            <ChipRow
              value={filters.gender}
              options={[
                { id: "Women" as const, label: "Kvinder" },
                { id: "Men" as const, label: "Mænd" },
                { id: "All" as const, label: "Begge" },
              ]}
              onChange={(v) => onChange({ gender: v })}
            />
            <p className="pt-1 text-[11.5px] font-medium text-[#475569]">Alder</p>
            <ChipRow
              value={filters.age}
              options={[
                { id: "18-24" as const, label: "18–24" },
                { id: "25-34" as const, label: "25–34" },
                { id: "35-44" as const, label: "35–44" },
                { id: "45-54" as const, label: "45–54" },
                { id: "55+" as const, label: "55+" },
              ]}
              onChange={(v) => onChange({ age: v })}
            />
          </Section>

          <Section title="Performance">
            <p className="text-[11.5px] font-medium text-[#475569]">Min. reach (Meta)</p>
            <ChipRow
              value={filters.minReach}
              options={[
                { id: "10k" as const, label: "10K+" },
                { id: "50k" as const, label: "50K+" },
                { id: "100k" as const, label: "100K+" },
                { id: "500k" as const, label: "500K+" },
              ]}
              onChange={(v) => onChange({ minReach: v })}
            />
            <div className="flex items-center justify-between rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-3 py-2">
              <div>
                <p className="text-[12px] font-semibold text-[#0F172A]">Kun skalerede ads</p>
                <p className="text-[10.5px] text-[#64748B]">3+ aktive duplikater</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={filters.scaledOnly}
                onClick={() => onChange({ scaledOnly: !filters.scaledOnly })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  filters.scaledOnly ? "bg-[#0027eb]" : "bg-[#CBD5E1]"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                    filters.scaledOnly ? "translate-x-[18px]" : "translate-x-[3px]"
                  }`}
                />
              </button>
            </div>
          </Section>

          <Section title="Platform">
            <ChipRow
              value={filters.platform}
              options={PLATFORM_OPTIONS.filter((p) => p.id !== "all").map((p) => ({
                id: p.id as string,
                label: p.label as string,
              }))}
              onChange={(v) => onChange({ platform: v })}
            />
          </Section>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#ECEFF5] bg-white px-4 py-3">
          <button
            type="button"
            onClick={resetAdvanced}
            disabled={activeCount === 0}
            className="text-[13px] font-medium text-[#334155] transition-colors hover:text-[#0F172A] disabled:opacity-40"
          >
            Nulstil
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-xl bg-[#0F172A] px-4 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#1E293B]"
          >
            {typeof resultCount === "number"
              ? `Vis ${resultCount.toLocaleString("da-DK")} ads`
              : "Færdig"}
          </button>
        </div>
      </FlakePopover>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Removable chips for every active filter, shown under the filter bar
// ---------------------------------------------------------------------------

export interface ExtraFilterChip {
  key: string;
  label: React.ReactNode;
  onRemove: () => void;
}

export function ActiveFilterChips({
  filters,
  onChange,
  brands,
  extraChips = [],
  onClearAll,
}: {
  filters: AdFilters;
  onChange: (patch: AdFiltersPatch) => void;
  brands?: Brand[];
  extraChips?: ExtraFilterChip[];
  onClearAll: () => void;
}) {
  const chips: ExtraFilterChip[] = [];
  const add = (key: keyof AdFilters, label: React.ReactNode) => {
    if (filters[key] === DEFAULT_AD_FILTERS[key]) return;
    chips.push({
      key,
      label,
      onRemove: () => onChange({ [key]: DEFAULT_AD_FILTERS[key] } as AdFiltersPatch),
    });
  };

  add("country", `${countryFlag(filters.country)} ${countryName(filters.country)}`);
  add(
    "brand",
    brands?.find((b) => b.id === filters.brand)?.name || "Brand"
  );
  add("media", MEDIA_OPTIONS.find((o) => o.id === filters.media)?.label);
  add("time", TIME_OPTIONS.find((o) => o.id === filters.time)?.label);
  add("creativeFormat", filters.creativeFormat);
  add("funnel", filters.funnel);
  add("awareness", filters.awareness);
  add("seasonal", filters.seasonal === "any" ? "Seasonal sales" : filters.seasonal);
  add(
    "gender",
    filters.gender === "Women" ? "Kvinder" : filters.gender === "Men" ? "Mænd" : "Begge køn"
  );
  add("age", `${filters.age} år`);
  add("minReach", `Reach ${filters.minReach.toUpperCase()}+`);
  add("scaledOnly", "Kun skalerede");
  add("platform", filters.platform);

  const all = [...chips, ...extraChips];
  if (all.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {all.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white py-0.5 pl-2.5 pr-1 text-[12px] font-medium text-[#0F172A]"
        >
          <span className="max-w-[180px] truncate">{chip.label}</span>
          <button
            type="button"
            data-no-glass="true"
            onClick={chip.onRemove}
            aria-label="Fjern filter"
            className="flex h-4.5 w-4.5 items-center justify-center rounded-full text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      {all.length > 1 && (
        <button
          type="button"
          onClick={onClearAll}
          className="px-1.5 text-[12px] font-semibold text-[#0027eb] hover:underline"
        >
          Ryd alle
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feed tabs (All · Trending · Following) and the Follow button for brands
// ---------------------------------------------------------------------------

export type AdFeedMode = "all" | "trending" | "following";

export function FeedTabs({
  value,
  onChange,
  counts,
}: {
  value: AdFeedMode;
  onChange: (mode: AdFeedMode) => void;
  counts?: Partial<Record<AdFeedMode, number | null>>;
}) {
  const tabs: { id: AdFeedMode; label: string; icon: React.ReactNode }[] = [
    { id: "all", label: "All", icon: <LayoutGrid className="h-3.5 w-3.5" /> },
    { id: "trending", label: "Trending", icon: <Flame className="h-3.5 w-3.5" /> },
    { id: "following", label: "Following", icon: <UserCheck className="h-3.5 w-3.5" /> },
  ];
  return (
    <div className="grid grid-cols-3 rounded-xl bg-[#EFEFF4] p-1 text-xs font-semibold lg:inline-flex lg:w-fit">
      {tabs.map((tab) => {
        const active = value === tab.id;
        const count = counts?.[tab.id];
        return (
          <button
            key={tab.id}
            type="button"
            data-no-glass="true"
            aria-pressed={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 transition-all lg:px-3.5 ${
              active ? "bg-white text-[#0F172A] shadow-xs" : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            <span className={active && tab.id === "trending" ? "text-[#F97316]" : ""}>
              {tab.icon}
            </span>
            <span>{tab.label}</span>
            {typeof count === "number" && (
              <span
                className={`font-mono-num text-[10.5px] font-semibold ${
                  active ? "text-[#475569]" : "text-[#94A3B8]"
                }`}
              >
                {count.toLocaleString("fr-FR")}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function FollowBrandButton({
  brandId,
  size = "md",
  className = "",
}: {
  brandId: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const followed = useFollowedBrands();
  const isFollowing = followed.has(brandId);
  return (
    <button
      type="button"
      data-no-glass="true"
      aria-pressed={isFollowing}
      onClick={(e) => {
        e.stopPropagation();
        toggleFollowBrand(brandId);
      }}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full font-semibold transition-colors ${
        size === "sm" ? "px-2.5 py-1 text-[11.5px]" : "px-3.5 py-1.5 text-[12.5px]"
      } ${
        isFollowing
          ? "border border-[#E2E6EF] bg-white text-[#334155] hover:border-[#FECACA] hover:text-[#E11D48]"
          : "bg-[#0027eb] text-white hover:bg-[#0020c4]"
      } ${className}`}
    >
      {isFollowing ? (
        <>
          <Check className="h-3.5 w-3.5" />
          Following
        </>
      ) : (
        <>
          <Plus className="h-3.5 w-3.5" />
          Follow
        </>
      )}
    </button>
  );
}
