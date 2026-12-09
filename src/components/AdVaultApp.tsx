"use client";

import React, {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUpDown,
  Award,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  Hammer,
  Heart,
  Info,
  ListFilter,
  Loader2,
  PackagePlus,
  Play,
  Plus,
  Radar,
  Search,
  Send,
  Store,
  Terminal,
  Users,
  X,
} from "lucide-react";
import type { Ad, Board, Brand, ConnectorStatus, MarketCode } from "@/lib/types";
import { SEED_ADS, SEED_BRANDS } from "@/lib/seed-data";
import { dedupeAds, getActiveDays } from "@/lib/url-parser";
import { buildAdRankIndex, sortAdsForExplore } from "@/lib/ad-ranking";
import { detectSeasonalSale, SEASONAL_SALE_TAGS } from "@/lib/seasonal-sales";
import { isReelEligibleAd } from "@/lib/reels-algorithm";
import {
  canMoveFolder,
  DEFAULT_LIKES_FOLDER,
  ensureLikesFolder,
  getChildFolders,
  getDescendantFolderIds,
  getFolderPath,
  isLikesFolder,
  LIKES_FOLDER_ID,
} from "@/lib/folder-tree";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  adMatchesAgeBucket,
  getCountryDisplay,
  summarizeAdAudience,
} from "@/lib/audience-insights";
import { preloadFeedWindow } from "@/lib/media-preloader";
import { AdCard } from "./AdCard";
import { AdDetailSheet } from "./AdDetailSheet";
import { AdReelsView } from "./AdReelsView";
import { CollectionsView } from "./CollectionsView";
import { ShopsTableView } from "./ShopsTableView";
import { ShopAnalyticsView } from "./ShopAnalyticsView";
import { SidebarPixelWave } from "./SidebarPixelWave";
import { McpModal } from "./McpModal";
import { AuthUserMenu } from "./AuthUserMenu";
import { MessagesView } from "./MessagesView";
import { MobileBottomNav, type MobileNavTarget } from "./MobileBottomNav";
import { MobileProfileView } from "./MobileProfileView";
import { ShareToColleagueSheet } from "./ShareToColleagueSheet";
import {
  ExploreSkeleton,
  FoldersSkeleton,
  ShopAnalyticsSkeleton,
  ShopsSkeleton,
} from "./Skeletons";
import {
  FlakePopover,
  FlakeSelect,
  type FlakeSelectOption,
} from "@/components/ui/FlakeDropdown";

type ActiveView = "shops" | "explore" | "folders" | "messages" | "profile";
type SortOption = "top" | "reach" | "longest" | "duplicated" | "newest";
type MinReachFilter = "all" | "10k" | "50k" | "100k" | "500k";
type GenderFilter = "all" | "Women" | "Men" | "All";
type AgeFilter = "all" | "18-24" | "25-34" | "35-44" | "45-54" | "55+";

type AdMarketCounts = {
  all: number;
  dk: number;
  us: number;
  rawTotal?: number;
};

const STORAGE_KEYS = {
  ads: "adtrack_ads_v7",
  brands: "adtrack_brands_v7",
  boards: "adtrack_boards_v7",
  stats: "adtrack_ad_counts_v1",
};

interface AdVaultAppProps {
  initialStatus: ConnectorStatus;
}

export function AdVaultApp({ initialStatus }: AdVaultAppProps) {
  const [ads, setAds] = useState<Ad[]>(() => dedupeAds(SEED_ADS));
  const [brands, setBrands] = useState<Brand[]>(SEED_BRANDS);
  const [boards, setBoards] = useState<Board[]>(() => [DEFAULT_LIKES_FOLDER]);
  const [hydrated, setHydrated] = useState(false);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [fullAdsLoaded, setFullAdsLoaded] = useState(false);
  const [baseServerCounts, setBaseServerCounts] = useState<AdMarketCounts | null>(null);
  const [filteredServerCounts, setFilteredServerCounts] = useState<AdMarketCounts | null>(null);

  // Navigation: Shops, Explore, Folders, Messages, Profile
  const [view, setView] = useState<ActiveView>("shops");
  const [unreadDmCount, setUnreadDmCount] = useState(0);
  const [navUser, setNavUser] = useState<{ avatarUrl: string | null; initials: string }>({
    avatarUrl: null,
    initials: "",
  });
  const [shareTarget, setShareTarget] = useState<{ ad?: Ad; brand?: Brand } | null>(null);
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const shopReturnOriginRef = useRef<{
    view: ActiveView;
    scrollY: number;
    workspaceScrollTop: number;
  } | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [quickFolderOpen, setQuickFolderOpen] = useState(false);
  const [quickFolderName, setQuickFolderName] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [reelsOpen, setReelsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const workspaceScrollRef = useRef<HTMLElement | null>(null);

  const scrollWorkspaceToTop = useCallback((smooth = false) => {
    const behavior: ScrollBehavior = smooth ? "smooth" : "auto";
    workspaceScrollRef.current?.scrollTo({ top: 0, behavior });
    window.scrollTo({ top: 0, behavior });
  }, []);

  const navigateWithSkeleton = useCallback(
    (fn: () => void) => {
      startTransition(() => {
        fn();
      });
      scrollWorkspaceToTop(false);
    },
    [scrollWorkspaceToTop]
  );

  // Explore state
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [aiSearchLoading, setAiSearchLoading] = useState(false);
  const [aiSearchResult, setAiSearchResult] = useState<{
    query: string;
    mode: "hybrid_vector" | "fts_fallback";
    totalMatched: number;
    configured: boolean;
    embeddedCount: number;
    ads: Ad[];
  } | null>(null);
  const aiSearchAbortRef = useRef<AbortController | null>(null);
  const [marketFilter, setMarketFilter] = useState<"ALL" | MarketCode>("ALL");
  const [mediaFilter, setMediaFilter] = useState<"all" | "video" | "image" | "carousel">("all");
  const [creativeFormatFilter, setCreativeFormatFilter] = useState<string>("all");
  const [funnelFilter, setFunnelFilter] = useState<"all" | "TOF" | "MOF" | "BOF">("all");
  const [awarenessFilter, setAwarenessFilter] = useState<string>("all");
  const [seasonalSaleFilter, setSeasonalSaleFilter] = useState<string>("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [countryFilter, setCountryFilter] = useState<string>("all");
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [ageFilter, setAgeFilter] = useState<AgeFilter>("all");
  const [minReachFilter, setMinReachFilter] = useState<MinReachFilter>("all");
  const [scaledOnly, setScaledOnly] = useState<boolean>(false);
  const [brandFilter, setBrandFilter] = useState<string>("all");
  const [timeFilter, setTimeFilter] = useState<"all" | "7d" | "30d" | "90d">("all");
  const [rankMin, setRankMin] = useState<number | null>(null);
  const [rankMax, setRankMax] = useState<number | null>(null);
  const [rankMinDraft, setRankMinDraft] = useState("");
  const [rankMaxDraft, setRankMaxDraft] = useState("");
  const [rankOpen, setRankOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const rankTriggerRef = useRef<HTMLButtonElement | null>(null);
  const filtersTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [sortBy, setSortBy] = useState<SortOption>("top");
  const [visibleLimit, setVisibleLimit] = useState(48);
  const [masonryCols, setMasonryCols] = useState(4);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const updateCols = () => {
      const w = window.innerWidth;
      if (w >= 1280) setMasonryCols(4);
      else if (w >= 1024) setMasonryCols(3);
      else if (w >= 640) setMasonryCols(2);
      else setMasonryCols(1);
    };
    updateCols();
    window.addEventListener("resize", updateCols);
    return () => window.removeEventListener("resize", updateCols);
  }, []);

  // Ad Detail Sheet
  const [activeAdId, setActiveAdId] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const fullAdsLoadedRef = useRef(false);
  const loadedBrandAdsRef = useRef<Set<string>>(new Set());

  const syncCatalog = async (payload: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch("/api/catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {});
    }

    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      let hadCachedBrands = false;
      let cachedCounts: AdMarketCounts | null = null;
      try {
        const preferredMarket = localStorage.getItem("flake_default_market");
        if (preferredMarket === "DK" || preferredMarket === "US") {
          setMarketFilter(preferredMarket);
        }
        const savedAds = localStorage.getItem(STORAGE_KEYS.ads);
        const savedBrands =
          localStorage.getItem(STORAGE_KEYS.brands) ||
          localStorage.getItem("adtrack_brands_v6");
        const savedBoards =
          localStorage.getItem(STORAGE_KEYS.boards) ||
          localStorage.getItem("adtrack_boards_v6") ||
          localStorage.getItem("adtrack_boards_v5");
        const savedStats = localStorage.getItem(STORAGE_KEYS.stats);

        if (savedStats) {
          const parsedStats: AdMarketCounts = JSON.parse(savedStats);
          if (
            parsedStats &&
            typeof parsedStats.all === "number" &&
            typeof parsedStats.dk === "number" &&
            typeof parsedStats.us === "number" &&
            parsedStats.all > 0
          ) {
            cachedCounts = parsedStats;
            setBaseServerCounts(parsedStats);
          }
        }

        if (savedBrands) {
          const parsed: Brand[] = JSON.parse(savedBrands);
          if (Array.isArray(parsed) && parsed.length > 0) {
            hadCachedBrands = true;
            const seedById = new Map(SEED_BRANDS.map((b) => [b.id, b]));
            const removedIds = new Set([
              "brand-mycomfort-dk",
              "brand-deepstash-com",
              "brand-barons-dk",
              "brand-gymshark-com",
              "brand-planetnusa-com",
              "brand-rains-com",
              "brand-colorfulstandard-com",
              "brand-nordgreen-com",
              "brand-shapingnewtomorrow-com",
              "brand-eyda-com",
              "brand-trueclassictees-com",
              "brand-us-dollarshaveclub-com",
              "brand-theoodie-com",
              "brand-loopearplugs-com",
              "brand-jonesroadbeauty-com",
              "brand-groovelife-com",
            ]);
            const refreshed = parsed
              .filter(
                (b) =>
                  !removedIds.has(b.id) &&
                  b.id !== "custom-media" &&
                  b.is_tracked !== false
              )
              .map((b) => {
                const sb = seedById.get(b.id);
                if (!sb) return b;
                if (sb.meta_page_id && sb.meta_page_id !== b.meta_page_id) {
                  return { ...sb, folder_ids: b.folder_ids || [] };
                }
                return {
                  ...b,
                  pixels:
                    (sb.pixels?.length || 0) > 0 ? sb.pixels : b.pixels || [],
                  shopify_apps:
                    (sb.shopify_apps?.length || 0) > 0
                      ? sb.shopify_apps
                      : b.shopify_apps || [],
                  is_shopify: sb.is_shopify || b.is_shopify,
                };
              });
            const existingIds = new Set(refreshed.map((b) => b.id));
            const newSeedBrands = SEED_BRANDS.filter((b) => !existingIds.has(b.id));
            setBrands([...newSeedBrands, ...refreshed]);
          }
        }
        if (savedAds) {
          const parsed: Ad[] = JSON.parse(savedAds);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const removedAdBrandIds = new Set([
              "brand-mycomfort-dk",
              "brand-deepstash-com",
              "brand-barons-dk",
              "brand-gymshark-com",
              "brand-planetnusa-com",
              "brand-rains-com",
              "brand-colorfulstandard-com",
              "brand-nordgreen-com",
              "brand-shapingnewtomorrow-com",
              "brand-eyda-com",
              "brand-trueclassictees-com",
              "brand-us-dollarshaveclub-com",
              "brand-theoodie-com",
              "brand-loopearplugs-com",
              "brand-jonesroadbeauty-com",
              "brand-groovelife-com",
            ]);
            const cleaned = parsed.filter(
              (a) =>
                !removedAdBrandIds.has(a.brand_id) &&
                !(a.brand_id === "brand-thenap-dk" && !a.landing_page_url?.includes("thenap"))
            );
            const existingIds = new Set(cleaned.map((a) => a.id));
            const newSeedAds = SEED_ADS.filter((a) => !existingIds.has(a.id));
            setAds(dedupeAds([...newSeedAds, ...cleaned]));
          }
        }
        if (savedBoards) {
          const parsed = JSON.parse(savedBoards);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setBoards(ensureLikesFolder(parsed));
          }
        }
      } catch {
        // fallback to scraped catalog
      }
      setHydrated(true);
      // Instant paint on repeat visits when localStorage already has the shop catalog
      if (hadCachedBrands) {
        setCatalogLoaded(true);
      }

      // Stage 1 (~350ms): Fast bootstrap with all 37 brands + folders + saved ads + newest 220 ads
      fetch("/api/catalog?mode=fast", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data) return;
          if (data.synced) {
            if (Array.isArray(data.brands) && data.brands.length > 0) {
              setBrands(data.brands);
            }
            if (Array.isArray(data.folders)) {
              setBoards(ensureLikesFolder(data.folders));
            }
            if (
              data.adCounts &&
              typeof data.adCounts.all === "number" &&
              typeof data.adCounts.dk === "number" &&
              typeof data.adCounts.us === "number"
            ) {
              const rawTotal = data.adCounts.all as number;
              // Keep exact cached deduped totals when DB row count hasn't changed; otherwise update immediately
              if (!cachedCounts || cachedCounts.rawTotal !== rawTotal) {
                setBaseServerCounts({
                  all: data.adCounts.all,
                  dk: data.adCounts.dk,
                  us: data.adCounts.us,
                  rawTotal,
                });
              }
            }
            if (Array.isArray(data.ads) && data.ads.length > 0) {
              startTransition(() => {
                setAds((prev) => {
                  const fastMap = new Map<string, Ad>();
                  for (const a of data.ads as Ad[]) fastMap.set(a.id, a);
                  // Keep any already-cached ads until Stage 2 replaces with the complete DB catalog
                  for (const a of prev) {
                    if (!fastMap.has(a.id)) fastMap.set(a.id, a);
                  }
                  return dedupeAds(Array.from(fastMap.values()));
                });
              });
            }
          }
          if (!cancelled) setCatalogLoaded(true);

          // Stage 2 (non-blocking background): Stream all ads in fast 500-row chunks (~450ms each, zero DB timeouts)
          if (data.synced) {
            const totalExpected =
              typeof data.totalAdsCount === "number" && data.totalAdsCount > 0
                ? data.totalAdsCount
                : 7000;
            const CHUNK_SIZE = 500;
            const totalPages = Math.min(20, Math.ceil(totalExpected / CHUNK_SIZE));

            (async () => {
              const collected: Ad[] = [];
              const CONCURRENCY = 2;
              for (let start = 0; start < totalPages; start += CONCURRENCY) {
                if (cancelled) return;
                const batchPages = Array.from(
                  { length: Math.min(CONCURRENCY, totalPages - start) },
                  (_, idx) => start + idx
                );
                const results = await Promise.all(
                  batchPages.map((p) =>
                    fetch(`/api/catalog?mode=ads&page=${p}&limit=${CHUNK_SIZE}`, {
                      cache: "no-store",
                    })
                      .then((r) => (r.ok ? r.json() : null))
                      .catch(() => null)
                  )
                );
                if (cancelled) return;
                let reachedEnd = false;
                const newlyFetched: Ad[] = [];
                for (const res of results) {
                  if (res?.synced && Array.isArray(res.ads)) {
                    newlyFetched.push(...(res.ads as Ad[]));
                    collected.push(...(res.ads as Ad[]));
                    if (!res.hasMore) reachedEnd = true;
                  }
                }
                if (newlyFetched.length > 0) {
                  startTransition(() => {
                    setAds((prev) => {
                      const byId = new Map<string, Ad>();
                      for (const a of prev) byId.set(a.id, a);
                      for (const a of newlyFetched) {
                        const existing = byId.get(a.id);
                        byId.set(
                          a.id,
                          existing
                            ? {
                                ...a,
                                board_ids:
                                  existing.board_ids?.length > 0
                                    ? existing.board_ids
                                    : a.board_ids,
                                user_notes: existing.user_notes || a.user_notes,
                              }
                            : a
                        );
                      }
                      return dedupeAds(Array.from(byId.values()));
                    });
                  });
                }
                if (reachedEnd) break;
              }
              if (!cancelled && collected.length > 0) {
                fullAdsLoadedRef.current = true;
                setFullAdsLoaded(true);
              }
            })();
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setCatalogLoaded(true);
        });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep mobile Profile nav avatar + unread DM badge synchronized
  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    let active = true;

    const extractNavUser = (
      user: { email?: string; user_metadata?: Record<string, unknown> } | null
    ) => {
      if (!user) {
        setNavUser({ avatarUrl: null, initials: "" });
        return;
      }
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      const rawName =
        (typeof meta.full_name === "string" && meta.full_name.trim()) ||
        (typeof meta.name === "string" && meta.name.trim()) ||
        user.email?.split("@")[0] ||
        "F";
      const avatarUrl =
        (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
        (typeof meta.picture === "string" && meta.picture.trim()) ||
        null;
      const parts = rawName.split(/\s+/).filter(Boolean);
      const initials =
        parts.length >= 2
          ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
          : rawName.slice(0, 2).toUpperCase();
      setNavUser({ avatarUrl, initials });
    };

    let unsubscribe: (() => void) | null = null;
    if (supabase) {
      supabase.auth
        .getUser()
        .then(({ data }) => {
          if (active) extractNavUser(data.user ?? null);
        })
        .catch(() => {});
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) extractNavUser(session?.user ?? null);
      });
      unsubscribe = () => subscription.unsubscribe();
    }

    const fetchUnreadDms = () => {
      fetch("/api/dm?summaryOnly=1", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (active && data?.ok && typeof data.unreadTotal === "number") {
            setUnreadDmCount(data.unreadTotal);
          }
        })
        .catch(() => {});
    };

    fetchUnreadDms();
    const poll = window.setInterval(fetchUnreadDms, 30_000);

    return () => {
      active = false;
      unsubscribe?.();
      window.clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      const persist = () => {
        try {
          localStorage.setItem(STORAGE_KEYS.brands, JSON.stringify(brands));
          localStorage.setItem(STORAGE_KEYS.boards, JSON.stringify(boards));
          // Keep lightweight localStorage cache (saved folder ads first + newest 200, stripping heavy audience_breakdown)
          const savedInFolders = ads.filter((a) => a.board_ids && a.board_ids.length > 0);
          const rest = ads.filter((a) => !a.board_ids || a.board_ids.length === 0).slice(0, 200);
          const leanCache = [...savedInFolders, ...rest].slice(0, 240).map((a) => {
            if (!a.audience_breakdown) return a;
            const copy = { ...a };
            delete copy.audience_breakdown;
            return copy;
          });
          localStorage.setItem(STORAGE_KEYS.ads, JSON.stringify(leanCache));
        } catch {
          // ignore quota errors
        }
      };
      const ric = (
        window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback;
      if (typeof ric === "function") ric(persist, { timeout: 2000 });
      else persist();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [ads, brands, boards, hydrated]);

  const handleOpenAd = useCallback((item: Ad) => {
    setActiveAdId(item.id);
  }, []);

  const handleToggleBoard = useCallback((adId: string, boardId: string) => {
    let adToArchive: Ad | null = null;
    setAds((prev) => {
      const existing = prev.find((a) => a.id === adId);
      if (!existing) return prev;
      const hasBoard = existing.board_ids.includes(boardId);
      const nextBoardIds = hasBoard
        ? existing.board_ids.filter((id) => id !== boardId)
        : [...existing.board_ids, boardId];
      const updatedAd: Ad = {
        ...existing,
        board_ids: nextBoardIds,
        is_favorite:
          boardId === LIKES_FOLDER_ID ? !hasBoard : existing.is_favorite,
      };
      syncCatalog({ action: "upsert_ad", ad: updatedAd });
      // Foreplay-style permanent archiving: whenever an ad is saved to a folder,
      // permanently mirror its expiring Meta CDN video & thumbnail into our own storage!
      if (
        !hasBoard &&
        (updatedAd.media_url.includes("fbcdn.net") ||
          updatedAd.thumbnail_url.includes("fbcdn.net"))
      ) {
        adToArchive = updatedAd;
      }
      return prev.map((a) => (a.id === adId ? updatedAd : a));
    });

    if (adToArchive) {
      const snapshot = adToArchive as Ad;
      fetch("/api/archive-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ad: snapshot }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.ok && data.archived && data.ad) {
            setAds((prev) =>
              prev.map((a) =>
                a.id === snapshot.id
                  ? {
                      ...a,
                      media_url: data.ad.media_url,
                      thumbnail_url: data.ad.thumbnail_url,
                      fallback_image_url: data.ad.fallback_image_url,
                      audio_url: data.ad.audio_url,
                    }
                  : a
              )
            );
          }
        })
        .catch(() => {});
    }
  }, []);

  const handleToggleFavorite = useCallback((adId: string, nextFav: boolean) => {
    let adToArchive: Ad | null = null;
    setAds((prev) => {
      const existing = prev.find((a) => a.id === adId);
      if (!existing) return prev;
      const hasLikesBoard = existing.board_ids.includes(LIKES_FOLDER_ID);
      const nextBoardIds = nextFav
        ? hasLikesBoard
          ? existing.board_ids
          : [...existing.board_ids, LIKES_FOLDER_ID]
        : existing.board_ids.filter((id) => id !== LIKES_FOLDER_ID);
      const updatedAd: Ad = {
        ...existing,
        is_favorite: nextFav,
        board_ids: nextBoardIds,
      };
      syncCatalog({ action: "upsert_ad", ad: updatedAd });
      if (
        nextFav &&
        (updatedAd.media_url.includes("fbcdn.net") ||
          updatedAd.thumbnail_url.includes("fbcdn.net"))
      ) {
        adToArchive = updatedAd;
      }
      return prev.map((a) => (a.id === adId ? updatedAd : a));
    });

    if (adToArchive) {
      const snapshot = adToArchive as Ad;
      fetch("/api/archive-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ad: snapshot }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.ok && data.archived && data.ad) {
            setAds((prev) =>
              prev.map((a) =>
                a.id === snapshot.id
                  ? {
                      ...a,
                      media_url: data.ad.media_url,
                      thumbnail_url: data.ad.thumbnail_url,
                      fallback_image_url: data.ad.fallback_image_url,
                      audio_url: data.ad.audio_url,
                    }
                  : a
              )
            );
          }
        })
        .catch(() => {});
    }
  }, []);

  const handleToggleBrandFolder = (brandId: string, boardId: string) => {
    const existing = brands.find((b) => b.id === brandId);
    if (!existing) return;
    const cur = existing.folder_ids || [];
    const hasFolder = cur.includes(boardId);
    const updatedBrand: Brand = {
      ...existing,
      folder_ids: hasFolder ? cur.filter((id) => id !== boardId) : [...cur, boardId],
    };
    setBrands((prev) => prev.map((b) => (b.id === brandId ? updatedBrand : b)));
    syncCatalog({ action: "upsert_brand", brand: updatedBrand });
  };

  const handleUpdateAd = useCallback((adId: string, patch: Partial<Ad>) => {
    setAds((prev) => {
      const existing = prev.find((a) => a.id === adId);
      if (!existing) return prev;
      const updatedAd: Ad = { ...existing, ...patch };
      syncCatalog({ action: "upsert_ad", ad: updatedAd });
      return prev.map((a) => (a.id === adId ? updatedAd : a));
    });
  }, []);

  const handleDeleteAd = (adId: string) => {
    setAds((prev) => prev.filter((a) => a.id !== adId));
    if (activeAdId === adId) setActiveAdId(null);
    syncCatalog({ action: "delete_ad", adId });
    showToast("Medie slettet");
  };

  const handleUpdateBrand = (brandId: string, patch: Partial<Brand>, freshAds?: Ad[]) => {
    const existing = brands.find((b) => b.id === brandId);
    if (!existing) return;
    const updatedBrand: Brand = { ...existing, ...patch };
    setBrands((prev) => prev.map((b) => (b.id === brandId ? updatedBrand : b)));
    if (freshAds && freshAds.length > 0) {
      setAds((prev) => {
        const otherAds = prev.filter((a) => a.brand_id !== brandId);
        return dedupeAds([...freshAds, ...otherAds]);
      });
    }
    syncCatalog({
      action: "upsert_brand_and_ads",
      brand: updatedBrand,
      ads: freshAds || [],
    });
  };

  const handleAddBrandWithAds = (brand: Brand, discoveredAds: Ad[] = []) => {
    const cleanDiscovered = dedupeAds(discoveredAds);
    setBrands((prev) => [brand, ...prev.filter((b) => b.id !== brand.id)]);
    if (cleanDiscovered.length > 0) {
      setAds((prev) => dedupeAds([...cleanDiscovered, ...prev]));
      showToast(
        `${brand.name} scrapet + ${cleanDiscovered.length} live Meta-annoncer tilføjet!`
      );
    } else {
      showToast(`${brand.name} scrapet og tilføjet til Shops!`);
    }
    syncCatalog({
      action: "upsert_brand_and_ads",
      brand,
      ads: cleanDiscovered,
    });
  };

  const handleCreateBoard = (
    name: string,
    accentColor?: string,
    parentId?: string | null
  ) => {
    const palette = ["#0027eb", "#16a34a", "#d97706", "#e11d48", "#0284c7"];
    const cleanParentId = parentId || null;
    const board: Board = {
      id: `folder-${Date.now()}`,
      name,
      description: "Personlig folder til videoer og Meta ads",
      accent_color: accentColor || palette[boards.length % palette.length],
      parent_id: cleanParentId,
      created_at: new Date().toISOString(),
    };
    setBoards((prev) => [...prev, board]);
    if (cleanParentId) {
      setExpandedFolders((prev) => ({ ...prev, [cleanParentId]: true }));
    }
    syncCatalog({ action: "upsert_folder", folder: board });
    showToast(
      cleanParentId ? `Subfolder "${name}" oprettet` : `Folder "${name}" oprettet`
    );
  };

  const handleUpdateBoard = (
    boardId: string,
    patch: { name: string; accent_color: string; parent_id?: string | null }
  ) => {
    const existing = boards.find((b) => b.id === boardId);
    if (!existing) return;
    const cleanName = patch.name.trim() || existing.name;
    const requestedParent =
      patch.parent_id !== undefined
        ? patch.parent_id || null
        : existing.parent_id ?? null;
    const safeParentId = canMoveFolder(boards, boardId, requestedParent)
      ? requestedParent
      : existing.parent_id ?? null;

    const updated: Board = {
      ...existing,
      name: cleanName,
      accent_color: patch.accent_color || existing.accent_color,
      parent_id: safeParentId,
    };
    setBoards((prev) => prev.map((b) => (b.id === boardId ? updated : b)));
    if (safeParentId) {
      setExpandedFolders((prev) => ({ ...prev, [safeParentId]: true }));
    }
    syncCatalog({ action: "upsert_folder", folder: updated });
    showToast(`Folder "${cleanName}" opdateret`);
  };

  const handleDeleteBoard = (boardId: string) => {
    if (isLikesFolder(boardId)) return;
    const deleted = boards.find((b) => b.id === boardId);
    const toDelete = new Set(getDescendantFolderIds(boards, boardId));

    const affectedAds: Ad[] = [];
    setBoards((prev) => prev.filter((b) => !toDelete.has(b.id)));
    setAds((prev) =>
      prev.map((a) => {
        const hasDeleted = a.board_ids.some((id) => toDelete.has(id));
        if (!hasDeleted) return a;
        const cleaned: Ad = {
          ...a,
          board_ids: a.board_ids.filter((id) => !toDelete.has(id)),
        };
        affectedAds.push(cleaned);
        return cleaned;
      })
    );
    setBrands((prev) =>
      prev.map((b) => ({
        ...b,
        folder_ids: (b.folder_ids || []).filter((id) => !toDelete.has(id)),
      }))
    );

    syncCatalog({ action: "delete_folder", folderId: boardId });
    for (const ad of affectedAds) {
      syncCatalog({ action: "upsert_ad", ad });
    }
    if (selectedFolderId && toDelete.has(selectedFolderId)) {
      setSelectedFolderId(deleted?.parent_id ?? null);
    }
  };

  const handleAddCustomAd = (newAd: Ad) => {
    setAds((prev) => [newAd, ...prev.filter((a) => a.id !== newAd.id)]);
    void syncCatalog({ action: "upsert_ad", ad: newAd }).then((ok) => {
      if (ok) {
        showToast("Medie gemt i folder");
      } else {
        showToast("Advarsel: Kunne ikke gemme medie i databasen");
      }
    });
  };

  const openShopAnalytics = useCallback(
    (brandId: string) => {
      if (!selectedShopId) {
        shopReturnOriginRef.current = {
          view,
          scrollY: typeof window !== "undefined" ? window.scrollY : 0,
          workspaceScrollTop: workspaceScrollRef.current?.scrollTop ?? 0,
        };
      }
      navigateWithSkeleton(() => {
        setSelectedShopId(brandId);
        setView("shops");
      });
      // If background full catalog hasn't finished yet, fetch this shop's complete ads in ~200ms
      if (!fullAdsLoadedRef.current && !loadedBrandAdsRef.current.has(brandId)) {
        loadedBrandAdsRef.current.add(brandId);
        fetch(`/api/catalog?brandId=${encodeURIComponent(brandId)}`, { cache: "no-store" })
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (!data?.synced || !Array.isArray(data.ads) || data.ads.length === 0) return;
            startTransition(() => {
              setAds((prev) => dedupeAds([...(data.ads as Ad[]), ...prev]));
            });
          })
          .catch(() => {
            loadedBrandAdsRef.current.delete(brandId);
          });
      }
    },
    [navigateWithSkeleton, selectedShopId, view]
  );

  const closeShopAnalytics = useCallback(() => {
    const origin = shopReturnOriginRef.current;
    shopReturnOriginRef.current = null;
    startTransition(() => {
      setSelectedShopId(null);
      if (origin && origin.view !== "shops") {
        setView(origin.view);
      }
    });
    if (origin) {
      const { scrollY, workspaceScrollTop } = origin;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          workspaceScrollRef.current?.scrollTo({
            top: workspaceScrollTop,
            behavior: "auto",
          });
          window.scrollTo({ top: scrollY, behavior: "auto" });
        });
      });
    }
  }, []);

  const runAiSearch = useCallback(
    async (rawQuery: string) => {
      const q = rawQuery.trim();
      aiSearchAbortRef.current?.abort();

      if (q.length < 2) {
        setAiSearchLoading(false);
        setAiSearchResult(null);
        return;
      }

      const controller = new AbortController();
      aiSearchAbortRef.current = controller;
      setAiSearchLoading(true);

      try {
        const res = await fetch("/api/ai-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            query: q,
            market: marketFilter !== "ALL" ? marketFilter : undefined,
            mediaType: mediaFilter !== "all" ? mediaFilter : undefined,
            creativeFormat: creativeFormatFilter !== "all" ? creativeFormatFilter : undefined,
            funnelStage: funnelFilter !== "all" ? funnelFilter : undefined,
            awarenessLevel: awarenessFilter !== "all" ? awarenessFilter : undefined,
            brandId: brandFilter !== "all" ? brandFilter : undefined,
            limit: 60,
          }),
        });
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;

        if (!res.ok || !data?.ok || !Array.isArray(data.ads)) {
          setAiSearchResult(null);
          return;
        }

        const matchedAds = data.ads as Ad[];
        setAiSearchResult({
          query: q,
          mode: data.mode === "hybrid_vector" ? "hybrid_vector" : "fts_fallback",
          totalMatched:
            typeof data.totalMatched === "number"
              ? data.totalMatched
              : matchedAds.length,
          configured: Boolean(data.configured),
          embeddedCount:
            typeof data.embeddedCount === "number" ? data.embeddedCount : 0,
          ads: matchedAds,
        });

        // Merge any ads not yet streamed into local catalog so opening/saving works seamlessly
        if (matchedAds.length > 0) {
          startTransition(() => {
            setAds((prev) => {
              const existingIds = new Set(prev.map((a) => a.id));
              const missing = matchedAds.filter((a) => !existingIds.has(a.id));
              if (missing.length === 0) return prev;
              return dedupeAds([...prev, ...missing]);
            });
          });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
      } finally {
        if (!controller.signal.aborted) {
          setAiSearchLoading(false);
        }
      }
    },
    [marketFilter, mediaFilter, creativeFormatFilter, funnelFilter, awarenessFilter, brandFilter]
  );

  // Always-on debounced (~350ms) hybrid semantic + FTS search for every Explore search
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      aiSearchAbortRef.current?.abort();
      return;
    }

    const timer = window.setTimeout(() => {
      void runAiSearch(q);
    }, 350);

    return () => {
      window.clearTimeout(timer);
    };
  }, [search, runAiSearch]);

  // Brand-relative Ad Rank & Impressions intelligence index across all deduplicated ads
  const dedupedAds = useMemo(() => dedupeAds(ads), [ads]);
  const dedupedAdsById = useMemo(
    () => new Map(dedupedAds.map((a) => [a.id, a])),
    [dedupedAds]
  );
  const adRankIndex = useMemo(
    () => buildAdRankIndex(dedupedAds, brands),
    [dedupedAds, brands]
  );

  // Non-market filtered Explore ads (used both for visibleAds and market-tab totals)
  const nonMarketFilteredAds = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return dedupedAds.filter((ad) => {
      if (
        ad.source_type === "instagram" ||
        ad.source_type === "manual" ||
        ad.tags.includes("custom-import") ||
        ad.tags.includes("custom-upload")
      ) {
        return false;
      }
      if (brandFilter !== "all" && ad.brand_id !== brandFilter) return false;
      if (mediaFilter !== "all") {
        const isRealCarousel =
          ad.media_type === "carousel" &&
          Array.isArray(ad.carousel_cards) &&
          ad.carousel_cards.length >= 2;
        if (mediaFilter === "carousel" && !isRealCarousel) return false;
        if (mediaFilter === "video" && (ad.media_type !== "video" || isRealCarousel)) return false;
        if (
          mediaFilter === "image" &&
          (ad.media_type === "video" || isRealCarousel)
        ) {
          return false;
        }
      }
      if (creativeFormatFilter !== "all") {
        const cf = (ad.ai_analysis?.creative_format || "").toLowerCase();
        if (cf !== creativeFormatFilter.toLowerCase()) return false;
      }
      if (funnelFilter !== "all") {
        if ((ad.ai_analysis?.funnel_stage || "").toUpperCase() !== funnelFilter) return false;
      }
      if (awarenessFilter !== "all") {
        const aw = (ad.ai_analysis?.awareness_level || "").toLowerCase();
        if (aw !== awarenessFilter.toLowerCase()) return false;
      }
      if (seasonalSaleFilter !== "all") {
        const saleTag = detectSeasonalSale(ad);
        if (seasonalSaleFilter === "any" && !saleTag) return false;
        if (seasonalSaleFilter !== "any" && saleTag !== seasonalSaleFilter) return false;
      }
      if (timeFilter !== "all") {
        const days = getActiveDays(ad.started_running_at);
        if (timeFilter === "7d" && days > 7) return false;
        if (timeFilter === "30d" && days > 30) return false;
        if (timeFilter === "90d" && days > 90) return false;
      }
      if (platformFilter !== "all") {
        if (!(ad.platforms || []).includes(platformFilter)) return false;
      }
      if (countryFilter !== "all") {
        const inTargeted = (ad.targeted_countries || []).includes(countryFilter);
        const inBreakdown = (ad.audience_breakdown || []).some(
          (b) => b.country === countryFilter
        );
        if (!inTargeted && !inBreakdown) return false;
      }
      if (genderFilter !== "all") {
        const aud = summarizeAdAudience(ad);
        if (!aud.hasBreakdown && !aud.targetGender) return false;
        if (aud.dominantGender !== genderFilter) return false;
      }
      if (ageFilter !== "all") {
        if (!adMatchesAgeBucket(ad, ageFilter)) return false;
      }
      if (minReachFilter !== "all") {
        const reach = ad.eu_reach || 0;
        const threshold =
          minReachFilter === "500k"
            ? 500_000
            : minReachFilter === "100k"
              ? 100_000
              : minReachFilter === "50k"
                ? 50_000
                : 10_000;
        if (reach < threshold) return false;
      }
      if (scaledOnly && (ad.duplicated_count || 1) < 3) {
        return false;
      }
      if (rankMin !== null || rankMax !== null) {
        const meta = adRankIndex.get(ad.id);
        const br = meta?.brandRank ?? 999;
        if (rankMin !== null && br < rankMin) return false;
        if (rankMax !== null && br > rankMax) return false;
      }
      if (q) {
        const ai = ad.ai_analysis;
        const haystack = [
          ad.brand_name,
          ad.brand_handle,
          ad.headline,
          ad.primary_text,
          ad.extracted_hook,
          ad.ai_transcript,
          ad.hook_category,
          ad.landing_page_url,
          ad.cta_text,
          ai?.creative_format,
          ai?.content_style,
          ai?.funnel_stage,
          ai?.awareness_level,
          detectSeasonalSale(ad, ai),
          ai?.scene_description,
          ai?.semantic_summary,
          ai?.visual_hook,
          ai?.creative_target,
          ...(ai?.visual_style || []),
          ...(ai?.visual_tags || []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    dedupedAds,
    adRankIndex,
    brandFilter,
    mediaFilter,
    creativeFormatFilter,
    funnelFilter,
    awarenessFilter,
    seasonalSaleFilter,
    platformFilter,
    countryFilter,
    genderFilter,
    ageFilter,
    minReachFilter,
    scaledOnly,
    timeFilter,
    rankMin,
    rankMax,
    deferredSearch,
  ]);

  const isAiSearchActive = Boolean(
    search.trim().length >= 2 &&
      aiSearchResult &&
      aiSearchResult.query === search.trim()
  );

  // Filtered & sorted Explore ads (merges always-on AI semantic hits on top with local matches)
  const visibleAds = useMemo(() => {
    const localMarketList =
      marketFilter === "ALL"
        ? nonMarketFilteredAds
        : nonMarketFilteredAds.filter((ad) =>
            marketFilter === "DK" ? ad.market === "DK" : ad.market !== "DK"
          );

    if (isAiSearchActive && aiSearchResult) {
      const serverFiltered = aiSearchResult.ads
        .map((ad) => dedupedAdsById.get(ad.id) ?? ad)
        .filter((ad) => {
          if (marketFilter !== "ALL") {
            if (marketFilter === "DK" && ad.market !== "DK") return false;
            if (marketFilter === "US" && ad.market === "DK") return false;
          }
          if (brandFilter !== "all" && ad.brand_id !== brandFilter) {
            return false;
          }
          if (mediaFilter !== "all") {
            const isRealCarousel =
              ad.media_type === "carousel" &&
              Array.isArray(ad.carousel_cards) &&
              ad.carousel_cards.length >= 2;
            if (mediaFilter === "carousel" && !isRealCarousel) return false;
            if (mediaFilter === "video" && (ad.media_type !== "video" || isRealCarousel)) {
              return false;
            }
            if (
              mediaFilter === "image" &&
              (ad.media_type === "video" || isRealCarousel)
            ) {
              return false;
            }
          }
          if (creativeFormatFilter !== "all") {
            const cf = (ad.ai_analysis?.creative_format || "").toLowerCase();
            if (cf !== creativeFormatFilter.toLowerCase()) return false;
          }
          if (funnelFilter !== "all") {
            if ((ad.ai_analysis?.funnel_stage || "").toUpperCase() !== funnelFilter) {
              return false;
            }
          }
          if (awarenessFilter !== "all") {
            const aw = (ad.ai_analysis?.awareness_level || "").toLowerCase();
            if (aw !== awarenessFilter.toLowerCase()) return false;
          }
          if (seasonalSaleFilter !== "all") {
            const saleTag = detectSeasonalSale(ad);
            if (seasonalSaleFilter === "any" && !saleTag) return false;
            if (seasonalSaleFilter !== "any" && saleTag !== seasonalSaleFilter) return false;
          }
          if (timeFilter !== "all") {
            const days = getActiveDays(ad.started_running_at);
            if (timeFilter === "7d" && days > 7) return false;
            if (timeFilter === "30d" && days > 30) return false;
            if (timeFilter === "90d" && days > 90) return false;
          }
          if (platformFilter !== "all" && !(ad.platforms || []).includes(platformFilter)) {
            return false;
          }
          if (countryFilter !== "all") {
            const inTargeted = (ad.targeted_countries || []).includes(countryFilter);
            const inBreakdown = (ad.audience_breakdown || []).some(
              (b) => b.country === countryFilter
            );
            if (!inTargeted && !inBreakdown) return false;
          }
          if (genderFilter !== "all") {
            const aud = summarizeAdAudience(ad);
            if (!aud.hasBreakdown && !aud.targetGender) return false;
            if (aud.dominantGender !== genderFilter) return false;
          }
          if (ageFilter !== "all" && !adMatchesAgeBucket(ad, ageFilter)) {
            return false;
          }
          if (minReachFilter !== "all") {
            const reach = ad.eu_reach || 0;
            const threshold =
              minReachFilter === "500k"
                ? 500_000
                : minReachFilter === "100k"
                  ? 100_000
                  : minReachFilter === "50k"
                    ? 50_000
                    : 10_000;
            if (reach < threshold) return false;
          }
          if (scaledOnly && (ad.duplicated_count || 1) < 3) {
            return false;
          }
          if (rankMin !== null || rankMax !== null) {
            const meta = adRankIndex.get(ad.id);
            const br = meta?.brandRank ?? 999;
            if (rankMin !== null && br < rankMin) return false;
            if (rankMax !== null && br > rankMax) return false;
          }
          return true;
        });

      const seenIds = new Set(serverFiltered.map((a) => a.id));
      const extras = localMarketList.filter((a) => !seenIds.has(a.id));
      return [...serverFiltered, ...extras];
    }

    const list = localMarketList;

    if (sortBy !== "top") {
      return [...list].sort((a, b) => {
        if (sortBy === "reach") {
          const diff = (b.eu_reach || 0) - (a.eu_reach || 0);
          if (diff !== 0) return diff;
          return (
            (adRankIndex.get(b.id)?.winnerScore || 0) -
            (adRankIndex.get(a.id)?.winnerScore || 0)
          );
        }
        if (sortBy === "longest") {
          return getActiveDays(b.started_running_at) - getActiveDays(a.started_running_at);
        }
        if (sortBy === "duplicated") {
          return (b.duplicated_count || 1) - (a.duplicated_count || 1);
        }
        return (
          new Date(b.started_running_at).getTime() -
          new Date(a.started_running_at).getTime()
        );
      });
    }

    return sortAdsForExplore(list, adRankIndex, brandFilter !== "all");
  }, [
    isAiSearchActive,
    aiSearchResult,
    dedupedAdsById,
    mediaFilter,
    creativeFormatFilter,
    funnelFilter,
    awarenessFilter,
    seasonalSaleFilter,
    timeFilter,
    platformFilter,
    countryFilter,
    genderFilter,
    ageFilter,
    minReachFilter,
    scaledOnly,
    rankMin,
    rankMax,
    nonMarketFilteredAds,
    adRankIndex,
    marketFilter,
    brandFilter,
    sortBy,
  ]);

  const exploreMasonryColumns = useMemo(() => {
    const cols: { ad: Ad; idx: number }[][] = Array.from(
      { length: Math.max(1, masonryCols) },
      () => []
    );
    visibleAds.slice(0, visibleLimit).forEach((ad, idx) => {
      cols[idx % cols.length].push({ ad, idx });
    });
    return cols;
  }, [visibleAds, visibleLimit, masonryCols]);

  const activeFilterCount =
    (mediaFilter !== "all" ? 1 : 0) +
    (creativeFormatFilter !== "all" ? 1 : 0) +
    (funnelFilter !== "all" ? 1 : 0) +
    (awarenessFilter !== "all" ? 1 : 0) +
    (seasonalSaleFilter !== "all" ? 1 : 0) +
    (platformFilter !== "all" ? 1 : 0) +
    (countryFilter !== "all" ? 1 : 0) +
    (genderFilter !== "all" ? 1 : 0) +
    (ageFilter !== "all" ? 1 : 0) +
    (minReachFilter !== "all" ? 1 : 0) +
    (scaledOnly ? 1 : 0);

  const hasAnyAdsFilter =
    marketFilter !== "ALL" ||
    brandFilter !== "all" ||
    timeFilter !== "all" ||
    activeFilterCount > 0 ||
    rankMin !== null ||
    rankMax !== null ||
    search.trim().length > 0;

  const resetAllAdsFilters = () => {
    setMarketFilter("ALL");
    setBrandFilter("all");
    setTimeFilter("all");
    setMediaFilter("all");
    setCreativeFormatFilter("all");
    setFunnelFilter("all");
    setAwarenessFilter("all");
    setSeasonalSaleFilter("all");
    setPlatformFilter("all");
    setCountryFilter("all");
    setGenderFilter("all");
    setAgeFilter("all");
    setMinReachFilter("all");
    setScaledOnly(false);
    setRankMin(null);
    setRankMax(null);
    setRankMinDraft("");
    setRankMaxDraft("");
    setSearch("");
    setAiSearchResult(null);
    setVisibleLimit(48);
  };

  // Predictive Instagram/TikTok-style media lookahead for Explore feed
  useEffect(() => {
    if (view !== "explore" || visibleAds.length === 0) return;
    preloadFeedWindow(visibleAds, Math.max(0, visibleLimit - 48), 40, 6);
  }, [view, visibleAds, visibleLimit]);

  // Bulletproof seamless infinite scroll for Explore (both IntersectionObserver + passive scroll listener)
  useEffect(() => {
    if (view !== "explore" || !catalogLoaded) return;
    if (visibleAds.length <= visibleLimit) return;

    const scrollCandidate = workspaceScrollRef.current;
    const overflowY = scrollCandidate
      ? window.getComputedStyle(scrollCandidate).overflowY
      : "";
    const scrollRoot =
      scrollCandidate && (overflowY === "auto" || overflowY === "scroll")
        ? scrollCandidate
        : null;

    let expanded = false;
    const loadNextBatch = () => {
      if (expanded) return;
      expanded = true;
      startTransition(() => {
        setVisibleLimit((prev) => Math.min(visibleAds.length, prev + 48));
      });
    };

    // 1. IntersectionObserver ~3 screens ahead of sentinel
    const node = loadMoreRef.current;
    let observer: IntersectionObserver | null = null;
    if (node) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) loadNextBatch();
        },
        { root: scrollRoot, rootMargin: "2600px 0px" }
      );
      observer.observe(node);
    }

    // 2. Passive rAF-throttled scroll fallback so fast flick-scrolling NEVER hits a roadblock
    let rafPending = false;
    const checkScrollDistance = () => {
      rafPending = false;
      if (expanded) return;
      if (scrollRoot) {
        const remaining =
          scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight;
        if (remaining < 2600) loadNextBatch();
      } else {
        const remaining =
          document.documentElement.scrollHeight -
          window.scrollY -
          window.innerHeight;
        if (remaining < 2600) loadNextBatch();
      }
    };

    const onScroll = () => {
      if (rafPending || expanded) return;
      rafPending = true;
      requestAnimationFrame(checkScrollDistance);
    };

    const target: EventTarget = scrollRoot || window;
    target.addEventListener("scroll", onScroll, { passive: true });
    // Also check immediately in case current viewport is already close to bottom
    const initRaf = requestAnimationFrame(checkScrollDistance);

    return () => {
      observer?.disconnect();
      target.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(initRaf);
    };
  }, [view, catalogLoaded, visibleAds.length, visibleLimit]);

  const activeAd = useMemo(
    () =>
      ads.find((a) => a.id === activeAdId) ||
      aiSearchResult?.ads.find((a) => a.id === activeAdId) ||
      null,
    [ads, aiSearchResult, activeAdId]
  );

  const selectedShop = useMemo(
    () => brands.find((b) => b.id === selectedShopId) || null,
    [brands, selectedShopId]
  );

  const paidAds = useMemo(
    () =>
      dedupedAds.filter(
        (ad) =>
          ad.source_type !== "instagram" &&
          ad.source_type !== "manual" &&
          !ad.tags.includes("custom-import") &&
          !ad.tags.includes("custom-upload")
      ),
    [dedupedAds]
  );
  const dkAdsCount = useMemo(
    () => paidAds.filter((a) => a.market === "DK").length,
    [paidAds]
  );
  const usAdsCount = useMemo(
    () => paidAds.filter((a) => a.market !== "DK").length,
    [paidAds]
  );

  // Persist exact deduplicated totals once Stage 2 finishes so next visit paints exact totals at 0ms
  useEffect(() => {
    if (!fullAdsLoaded || paidAds.length === 0) return;
    try {
      const stats: AdMarketCounts = {
        all: paidAds.length,
        dk: dkAdsCount,
        us: usAdsCount,
        rawTotal: baseServerCounts?.rawTotal,
      };
      localStorage.setItem(STORAGE_KEYS.stats, JSON.stringify(stats));
    } catch {
      // ignore storage errors
    }
  }, [fullAdsLoaded, paidAds.length, dkAdsCount, usAdsCount, baseServerCounts?.rawTotal]);

  const hasNonMarketFilters =
    brandFilter !== "all" ||
    mediaFilter !== "all" ||
    timeFilter !== "all" ||
    scaledOnly ||
    deferredSearch.trim().length > 0 ||
    platformFilter !== "all" ||
    countryFilter !== "all" ||
    genderFilter !== "all" ||
    ageFilter !== "all" ||
    minReachFilter !== "all" ||
    rankMin !== null ||
    rankMax !== null;

  // While Stage 2 is still streaming, fetch exact server-side totals when any non-market filter is active
  // (and immediately load the selected brand's ads if brandFilter is set!)
  useEffect(() => {
    if (fullAdsLoaded) {
      return;
    }

    if (brandFilter !== "all" && !loadedBrandAdsRef.current.has(brandFilter)) {
      loadedBrandAdsRef.current.add(brandFilter);
      fetch(`/api/catalog?brandId=${encodeURIComponent(brandFilter)}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data?.synced || !Array.isArray(data.ads) || data.ads.length === 0) return;
          startTransition(() => {
            setAds((prev) => dedupeAds([...(data.ads as Ad[]), ...prev]));
          });
        })
        .catch(() => {
          loadedBrandAdsRef.current.delete(brandFilter);
        });
    }

    if (!hasNonMarketFilters) {
      return;
    }

    let cancelled = false;
    const params = new URLSearchParams({ mode: "counts" });
    if (brandFilter !== "all") params.set("brand", brandFilter);
    if (mediaFilter !== "all") params.set("media", mediaFilter);
    if (timeFilter !== "all") params.set("time", timeFilter);
    if (scaledOnly) params.set("scaled", "1");
    if (deferredSearch.trim()) params.set("q", deferredSearch.trim());

    const delay = deferredSearch.trim() ? 120 : 0;
    const timer = window.setTimeout(() => {
      fetch(`/api/catalog?${params.toString()}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data?.synced || !data.counts) return;
          setFilteredServerCounts(data.counts as AdMarketCounts);
        })
        .catch(() => {});
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    fullAdsLoaded,
    hasNonMarketFilters,
    brandFilter,
    mediaFilter,
    timeFilter,
    scaledOnly,
    deferredSearch,
  ]);

  const filteredMarketCounts = useMemo<AdMarketCounts>(() => {
    let dk = 0;
    let us = 0;
    for (const ad of nonMarketFilteredAds) {
      if (ad.market === "DK") dk++;
      else us++;
    }
    return { all: dk + us, dk, us };
  }, [nonMarketFilteredAds]);

  // Display totals strictly based on active filters across the FULL catalog — never partial chunk counts
  const displayMarketCounts: AdMarketCounts | null = useMemo(() => {
    if (fullAdsLoaded) return filteredMarketCounts;
    if (hasNonMarketFilters) {
      return filteredServerCounts ?? baseServerCounts;
    }
    return baseServerCounts;
  }, [
    fullAdsLoaded,
    filteredMarketCounts,
    hasNonMarketFilters,
    filteredServerCounts,
    baseServerCounts,
  ]);

  const displayAdsTotal: number | null = useMemo(() => {
    if (isAiSearchActive) return visibleAds.length;
    if (!displayMarketCounts) return null;
    if (marketFilter === "DK") return displayMarketCounts.dk;
    if (marketFilter === "US") return displayMarketCounts.us;
    return displayMarketCounts.all;
  }, [isAiSearchActive, visibleAds.length, displayMarketCounts, marketFilter]);

  const availableAdCountries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ad of paidAds) {
      const codes = new Set<string>();
      for (const c of ad.targeted_countries || []) codes.add(c);
      for (const b of ad.audience_breakdown || []) codes.add(b.country);
      for (const code of codes) {
        if (code) counts.set(code, (counts.get(code) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([code, count]) => ({ ...getCountryDisplay(code), count }));
  }, [paidAds]);

  const sortSelectOptions = useMemo<FlakeSelectOption[]>(
    () => [
      { value: "top", label: "Top Performing" },
      { value: "reach", label: "Highest Reach" },
      { value: "newest", label: "Newest" },
      { value: "longest", label: "Longest Active" },
      { value: "duplicated", label: "Most Duplicated" },
    ],
    []
  );

  const brandSelectOptions = useMemo<FlakeSelectOption[]>(
    () => [
      { value: "all", label: `${brands.length} Brands` },
      ...brands.map((b) => ({
        value: b.id,
        label: b.name,
        icon:
          b.logo_url && !b.logo_url.startsWith("data:,") ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={b.logo_url}
            alt=""
            className="h-4 w-4 rounded-full border border-[#ECEFF5] bg-white object-cover"
          />
        ) : (
          <span
            className="flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold text-white"
            style={{ backgroundColor: b.avatar_color || "#0F172A" }}
          >
            {b.avatar_initials.slice(0, 2)}
          </span>
        ),
      })),
    ],
    [brands]
  );

  const timeSelectOptions = useMemo<FlakeSelectOption[]>(
    () => [
      { value: "all", label: "All time" },
      { value: "7d", label: "Last 7 days" },
      { value: "30d", label: "Last 30 days" },
      { value: "90d", label: "Last 90 days" },
    ],
    []
  );

  const activeAncestorIds = useMemo(() => {
    if (!selectedFolderId) return new Set<string>();
    return new Set(
      getFolderPath(boards, selectedFolderId)
        .slice(0, -1)
        .map((b) => b.id)
    );
  }, [boards, selectedFolderId]);

  const renderSidebarFolderNode = (board: Board, depth = 0): React.ReactNode => {
    const children = getChildFolders(boards, board.id);
    const hasChildren = children.length > 0;
    const isExpanded =
      Boolean(expandedFolders[board.id]) || activeAncestorIds.has(board.id);
    const descendantIds = new Set(getDescendantFolderIds(boards, board.id));
    const count = ads.filter((a) =>
      a.board_ids.some((id) => descendantIds.has(id))
    ).length;
    const active = view === "folders" && selectedFolderId === board.id;

    return (
      <div key={board.id} className="space-y-0.5">
        <div
          className="flex items-center rounded-lg pr-2 transition-colors hover:bg-white/[0.06]"
          style={{
            paddingLeft: `${depth * 12 + 4}px`,
            ...(active
              ? {
                  backgroundColor: "rgba(255,255,255,0.11)",
                  color: "#FFFFFF",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.14)",
                }
              : { color: "rgba(255,255,255,0.54)" }),
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              data-no-glass="true"
              onClick={() =>
                setExpandedFolders((prev) => ({
                  ...prev,
                  [board.id]: !isExpanded,
                }))
              }
              aria-label={isExpanded ? `Skjul ${board.name}` : `Vis ${board.name}`}
              className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-white/45 hover:text-white"
            >
              <ChevronRight
                className={`h-3 w-3 transition-transform duration-150 ${
                  isExpanded ? "rotate-90 text-white/75" : ""
                }`}
              />
            </button>
          ) : (
            <span className="w-5 shrink-0" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={() => {
              navigateWithSkeleton(() => {
                setSelectedFolderId(board.id);
                setSelectedShopId(null);
                setView("folders");
              });
            }}
            className="flex min-w-0 flex-1 items-center justify-between py-1.5 text-left text-[12.5px]"
          >
            <span className="flex min-w-0 items-center gap-2">
              {isLikesFolder(board.id) ? (
                <Heart
                  className="h-3 w-3 shrink-0 fill-current"
                  style={{ color: board.accent_color }}
                />
              ) : (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: board.accent_color }}
                />
              )}
              <span className="truncate">{board.name}</span>
            </span>
            <span className="ml-2 shrink-0 font-mono-num text-[10.5px] text-white/35">
              {count}
            </span>
          </button>
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-0.5">
            {children.map((child) => renderSidebarFolderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
    {/* COMPACT FIXED SOLID WHITE MOBILE TOP BAR (root-level fixed at top: 0 for WebKit edge sampling, Antigravity-tight height) */}
    <header className="mobile-pwa-header fixed inset-x-0 top-0 z-40 flex items-center justify-between border-b border-[#E6E9F0] bg-white px-4 pb-2.5 text-[#0F172A] lg:hidden">
      <button
        type="button"
        data-no-glass="true"
        onClick={() => {
          navigateWithSkeleton(() => {
            setView("shops");
            setSelectedShopId(null);
            setSelectedFolderId(null);
          });
        }}
        className="flex items-center"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/flake-wordmark-dark.png"
          alt="Flake"
          className="h-[22px] w-auto select-none"
        />
      </button>
      <div className="flex items-center gap-2">
        {view === "explore" && !selectedShop && (
          <button
            type="button"
            data-no-glass="true"
            onClick={() => setReelsOpen(true)}
            aria-label="Åbn Shorts-tilstand"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E6E9F0] bg-[#F8FAFC] text-[#0F172A] transition-colors hover:bg-[#F1F5F9] active:scale-95"
          >
            <Play className="h-3.5 w-3.5 fill-current text-[#0F172A]" />
          </button>
        )}
      </div>
    </header>
    <div className="flake-app-shell flex w-full overflow-hidden bg-[#F7F8FB] lg:bg-[#050811]">
      {/* =====================================================================
          ADTRACK OBSIDIAN SIDEBAR — FIXED APP SHELL FRAME (EXTENDS 24PX UNDER ROUNDED CORNER)
         ===================================================================== */}
      <aside className="adtrack-sidebar relative hidden h-full w-[266px] shrink-0 flex-col py-5 pl-3.5 pr-[38px] text-white lg:flex">
        <SidebarPixelWave />
        {/* Brand Wordmark */}
        <button
          type="button"
          data-no-glass="true"
          onClick={() => {
            navigateWithSkeleton(() => {
              setView("shops");
              setSelectedShopId(null);
              setSelectedFolderId(null);
            });
          }}
          className="mb-7 flex items-center px-2.5 text-left"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/flake-wordmark-white.png"
            alt="Flake"
            className="h-[19px] w-auto select-none"
          />
        </button>

        {/* SECTION 1: DISCOVER (Shops + Explore ONLY) */}
        <div className="space-y-1">
          <p className="px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/35">
            Discover
          </p>

          <button
            type="button"
            onClick={() => {
              navigateWithSkeleton(() => {
                setView("shops");
                setSelectedShopId(null);
                setSelectedFolderId(null);
              });
            }}
            className="flex w-full items-center rounded-xl px-3 py-2.5 font-display text-[13.5px] font-semibold transition-all"
            style={
              view === "shops"
                ? {
                    backgroundColor: "rgba(255,255,255,0.11)",
                    color: "#FFFFFF",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)",
                  }
                : { color: "rgba(255,255,255,0.62)" }
            }
          >
            <span className="flex items-center gap-2.5">
              <Store className="h-[17px] w-[17px]" />
              Shops
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              navigateWithSkeleton(() => {
                setView("explore");
                setSelectedShopId(null);
                setSelectedFolderId(null);
              });
            }}
            className="flex w-full items-center rounded-xl px-3 py-2.5 font-display text-[13.5px] font-semibold transition-all"
            style={
              view === "explore"
                ? {
                    backgroundColor: "rgba(255,255,255,0.11)",
                    color: "#FFFFFF",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)",
                  }
                : { color: "rgba(255,255,255,0.62)" }
            }
          >
            <span className="flex items-center gap-2.5">
              <Radar className="h-[17px] w-[17px]" />
              Ads
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              navigateWithSkeleton(() => {
                setView("messages");
                setSelectedShopId(null);
                setSelectedFolderId(null);
              });
            }}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 font-display text-[13.5px] font-semibold transition-all"
            style={
              view === "messages"
                ? {
                    backgroundColor: "rgba(255,255,255,0.11)",
                    color: "#FFFFFF",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)",
                  }
                : { color: "rgba(255,255,255,0.62)" }
            }
          >
            <span className="flex items-center gap-2.5">
              <Send className="h-[17px] w-[17px]" />
              Beskeder
            </span>
            {unreadDmCount > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e11d48] px-1 font-mono-num text-[10px] font-bold text-white">
                {unreadDmCount}
              </span>
            )}
          </button>
        </div>

        {/* SECTION 2: FOLDERS */}
        <div className="mt-7 flex min-h-0 flex-1 flex-col space-y-1">
          <div className="flex items-center justify-between px-3 pb-1.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/35">
              Folders
            </p>
            <button
              type="button"
              onClick={() => setQuickFolderOpen((v) => !v)}
              title="Ny folder"
              className="flex h-5 w-5 items-center justify-center rounded-md text-white/45 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              navigateWithSkeleton(() => {
                setView("folders");
                setSelectedFolderId(null);
                setSelectedShopId(null);
              });
            }}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 font-display text-[13.5px] font-semibold transition-all"
            style={
              view === "folders" && !selectedFolderId
                ? {
                    backgroundColor: "rgba(255,255,255,0.11)",
                    color: "#FFFFFF",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)",
                  }
                : { color: "rgba(255,255,255,0.68)" }
            }
          >
            <span className="flex items-center gap-2.5">
              <Folder className="h-[17px] w-[17px]" />
              Folders
            </span>
            <span className="font-mono-num text-[10.5px] text-white/45">
              {boards.length}
            </span>
          </button>

          {quickFolderOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!quickFolderName.trim()) return;
                handleCreateBoard(quickFolderName.trim());
                setQuickFolderName("");
                setQuickFolderOpen(false);
              }}
              className="px-2 py-1"
            >
              <input
                type="text"
                autoFocus
                value={quickFolderName}
                onChange={(e) => setQuickFolderName(e.target.value)}
                placeholder="Folder navn + Enter"
                className="w-full rounded-lg border border-white/15 bg-white/[0.08] px-2.5 py-1.5 text-xs text-white outline-none placeholder:text-white/40 focus:border-[#4D6BFF]"
              />
            </form>
          )}

          {/* Nested Folder Tree List */}
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pl-1 pt-1">
            {getChildFolders(boards, null).map((board) =>
              renderSidebarFolderNode(board, 0)
            )}
          </div>
        </div>

        {/* Bottom Sidebar Footer: MCP Server + Chrome Extension + Request a Feature + Affiliate + Profile Placeholder */}
        <div className="relative z-10 mt-3 shrink-0 space-y-1 border-t border-white/[0.08] pt-3">
          <button
            type="button"
            data-no-glass="true"
            onClick={() => setMcpModalOpen(true)}
            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left text-[13px] font-medium text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Terminal className="h-[17px] w-[17px] shrink-0 text-white/75" />
              <span className="truncate">MCP Server</span>
            </span>
            <span className="my-0.5 inline-flex shrink-0 items-center justify-center rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold leading-none tracking-[0.01em] text-white/75 ring-1 ring-white/15">
              {initialStatus.mcp ? "Live" : "Setup"}
            </span>
          </button>

          <button
            type="button"
            data-no-glass="true"
            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left text-[13px] font-medium text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <PackagePlus className="h-[17px] w-[17px] shrink-0 text-white/75" />
              <span className="truncate">Chrome extension</span>
            </span>
            <span className="my-0.5 inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#233985]/70 to-[#162457]/75 px-2 py-0.5 text-[10px] font-semibold leading-none tracking-[0.01em] text-[#B9CBFF] ring-1 ring-[#6B88FF]/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
              New
            </span>
          </button>

          <button
            type="button"
            data-no-glass="true"
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <Hammer className="h-[17px] w-[17px] shrink-0 text-white/75" />
            <span className="truncate">Request a feature</span>
          </button>

          <button
            type="button"
            data-no-glass="true"
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <Users className="h-[17px] w-[17px] shrink-0 text-white/75" />
            <span className="truncate">Affiliate program</span>
          </button>

          <AuthUserMenu variant="sidebar" className="!mt-4" />
        </div>
      </aside>

      {/* =====================================================================
          STATIONARY WORKSPACE FRAME — ONLY INNER <main> SCROLLS (MOBILE + DESKTOP)
         ===================================================================== */}
      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-[#F7F8FB] lg:relative lg:z-10 lg:-ml-6 lg:rounded-tl-[24px] lg:bg-white">
        {/* SCROLLABLE WORKSPACE CONTENT VIEWPORT */}
        <main
          ref={workspaceScrollRef}
          data-scroll-root="true"
          className="workspace-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F7F8FB] px-3.5 pt-[calc(env(safe-area-inset-top,0px)+58px)] pb-[calc(7rem+env(safe-area-inset-bottom,0px))] text-[#0F172A] sm:px-6 lg:bg-transparent lg:px-7 lg:py-6 lg:pb-12"
        >
          {/* Global Live Toast */}
          {toast && (
            <div className="mb-4 inline-flex items-center gap-2 rounded-xl border border-[#E2E6EF] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F172A]">
              <Check className="h-3.5 w-3.5 text-[#16A34A]" />
              {toast}
            </div>
          )}

          {/* UNIFORM SKELETON LOADING ON INITIAL HYDRATION */}
          {!catalogLoaded ? (
            view === "explore" ? (
              <ExploreSkeleton />
            ) : view === "folders" ? (
              <FoldersSkeleton />
            ) : selectedShop ? (
              <ShopAnalyticsSkeleton />
            ) : (
              <ShopsSkeleton />
            )
          ) : (
            <>
          {/* =================================================================
              VIEW 1: SHOPS (Table Explorer + Full Trendtrack Shop Analytics)
             ================================================================= */}
          {view === "shops" && selectedShop && (
            <ShopAnalyticsView
              brand={selectedShop}
              ads={ads}
              boards={boards}
              onBack={closeShopAnalytics}
              onOpenAd={(ad) => setActiveAdId(ad.id)}
              onToggleBoard={handleToggleBoard}
              onToggleBrandFolder={handleToggleBrandFolder}
              onUpdateBrand={handleUpdateBrand}
              onShareBrand={(b) => setShareTarget({ brand: b })}
            />
          )}

          {view === "shops" && (
            <div className={selectedShop ? "hidden" : undefined}>
              <ShopsTableView
                brands={brands}
                ads={ads}
                boards={boards}
                onOpenShop={openShopAnalytics}
                onAddBrand={handleAddBrandWithAds}
                onToggleBrandFolder={handleToggleBrandFolder}
              />
            </div>
          )}

          {/* =================================================================
              VIEW 2: ADS (Clean Masonry Ad Discovery)
             ================================================================= */}
          {view === "explore" && (
            <div className="animate-view-in space-y-4">
              {/* Header: Title + live count left · Centered top search + AI Search toggle middle · balanced spacer right */}
              <div className="space-y-2">
                <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_minmax(320px,520px)_1fr]">
                  <div className="flex items-center gap-3">
                    <h1 className="font-display text-[22px] font-bold leading-tight text-[#0F172A]">
                      Ads
                    </h1>
                    <span className="inline-flex min-w-[46px] items-center justify-center rounded-xl border border-[#ECEFF5] bg-white px-2.5 py-1 font-mono-num text-[12.5px] font-semibold text-[#334155] shadow-[0_2px_8px_rgba(15,23,42,0.06)]">
                      {displayAdsTotal !== null ? (
                        displayAdsTotal.toLocaleString("fr-FR")
                      ) : (
                        <span className="inline-block h-3.5 w-9 animate-pulse rounded bg-[#EEF1F6]" />
                      )}
                    </span>
                  </div>

                  {/* Centered Top Search Bar with Always-On AI + Semantic Search */}
                  <div className="flex w-full items-center gap-2 rounded-xl border border-[#E6E9F0] bg-white px-3 py-1 shadow-[0_1px_3px_rgba(15,23,42,0.03)] transition-all focus-within:border-[#CBD5E1] focus-within:shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08)]">
                    {aiSearchLoading ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0027eb]" />
                    ) : (
                      <Search className="h-4 w-4 shrink-0 text-[#94A3B8]" />
                    )}
                    <input
                      id="explore-search-input"
                      type="search"
                      value={search}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSearch(val);
                        if (val.trim().length < 2) {
                          aiSearchAbortRef.current?.abort();
                          setAiSearchLoading(false);
                          setAiSearchResult(null);
                        }
                        setVisibleLimit(48);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && search.trim().length >= 2) {
                          e.preventDefault();
                          void runAiSearch(search);
                        }
                      }}
                      placeholder="Søg efter hvad der sker i videoen, format eller brand (fx claymation, UGC, pixar)..."
                      className="min-w-0 flex-1 bg-transparent py-1 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8] sm:text-[13px]"
                    />
                    {search && (
                      <button
                        type="button"
                        data-no-glass="true"
                        onClick={() => {
                          aiSearchAbortRef.current?.abort();
                          setSearch("");
                          setAiSearchResult(null);
                          setAiSearchLoading(false);
                          setVisibleLimit(48);
                        }}
                        aria-label="Clear search"
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#94A3B8] transition-colors hover:bg-[#F1F5F9] hover:text-[#475569]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="hidden md:block" />
                </div>
              </div>

              {/* UNIFIED FILTER BAR — Exact same layout & bordered pill design as Shops */}
              <div className="space-y-2.5 lg:flex lg:items-center lg:justify-between lg:gap-3 lg:space-y-0">
                {/* Clean Segmented Market Control (Alle · DK · US & Global) */}
                <div className="grid grid-cols-3 rounded-xl bg-[#EFEFF4] p-1 text-xs font-semibold lg:inline-flex lg:w-fit">
                  {[
                    { id: "ALL" as const, label: "Alle", count: displayMarketCounts?.all ?? null },
                    { id: "DK" as const, label: "DK", count: displayMarketCounts?.dk ?? null },
                    { id: "US" as const, label: "US & Global", count: displayMarketCounts?.us ?? null },
                  ].map((m) => {
                    const active = marketFilter === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setMarketFilter(m.id);
                          setVisibleLimit(48);
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 transition-all lg:px-3 ${
                          active
                            ? "bg-white text-[#0F172A] shadow-xs"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        <span>{m.label}</span>
                        <span
                          className={`font-mono-num text-[10.5px] font-semibold ${
                            active ? "text-[#475569]" : "text-[#94A3B8]"
                          }`}
                        >
                          {m.count !== null ? (
                            m.count.toLocaleString("fr-FR")
                          ) : (
                            <span className="inline-block h-2.5 w-7 animate-pulse rounded bg-[#E2E8F0] align-middle" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Right Bordered Controls: 2x2 symmetrical grid + full-width sort on mobile, single inline row on desktop */}
                <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:items-center lg:gap-1.5">
                  {/* Brands */}
                  <FlakeSelect
                    ariaLabel="Vælg shop"
                    value={brandFilter}
                    onChange={(val) => {
                      setBrandFilter(val);
                      setVisibleLimit(48);
                    }}
                    options={brandSelectOptions}
                    icon={<Building2 className="h-3.5 w-3.5 text-[#475569]" />}
                    variant="bordered"
                    align="left"
                    menuWidth={240}
                    isActive={brandFilter !== "all"}
                    triggerClassName="lg:max-w-[170px]"
                  />

                  {/* Timeframe */}
                  <FlakeSelect
                    ariaLabel="Tidsperiode"
                    value={timeFilter}
                    onChange={(val) => {
                      setTimeFilter(val as "all" | "7d" | "30d" | "90d");
                      setVisibleLimit(48);
                    }}
                    options={timeSelectOptions}
                    icon={<Calendar className="h-3.5 w-3.5 text-[#475569]" />}
                    variant="bordered"
                    align="right"
                    menuWidth={195}
                    isActive={timeFilter !== "all"}
                  />

                  {/* Ad Rank Min-Max Popover (bordered pill matching Shops) */}
                  <div className="relative">
                    <button
                      ref={rankTriggerRef}
                      type="button"
                      onClick={() => {
                        setFiltersOpen(false);
                        setRankMinDraft(rankMin !== null ? String(rankMin) : "");
                        setRankMaxDraft(rankMax !== null ? String(rankMax) : "");
                        setRankOpen((v) => !v);
                      }}
                      className={`inline-flex w-full items-center justify-between gap-1.5 rounded-xl border bg-white px-3 py-2 text-[13px] font-medium transition-colors lg:w-auto lg:text-xs ${
                        rankMin !== null || rankMax !== null || rankOpen
                          ? "border-[#CBD5E1] text-[#0F172A]"
                          : "border-[#E6E9F0] text-[#334155] hover:border-[#CBD5E1]"
                      }`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <Award className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
                        <span className="truncate">
                          {rankMin !== null || rankMax !== null
                            ? `Rank ${rankMin ?? 1}–${rankMax ?? "∞"}`
                            : "Ad Rank"}
                        </span>
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-[#64748B] transition-transform duration-150 ${
                          rankOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    <FlakePopover
                      open={rankOpen}
                      onOpenChange={setRankOpen}
                      anchorRef={rankTriggerRef}
                      align="right"
                      width={330}
                    >
                      <div className="space-y-3.5 p-4">
                        <div className="flex items-center gap-3">
                          <input
                            type="number"
                            min={1}
                            inputMode="numeric"
                            value={rankMinDraft}
                            onChange={(e) => setRankMinDraft(e.target.value)}
                            placeholder="Min"
                            className="w-full border-b border-[#E2E6EF] bg-transparent py-1.5 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8] focus:border-[#0F172A] sm:text-[14px]"
                          />
                          <span className="text-[#94A3B8]">-</span>
                          <input
                            type="number"
                            min={1}
                            inputMode="numeric"
                            value={rankMaxDraft}
                            onChange={(e) => setRankMaxDraft(e.target.value)}
                            placeholder="50"
                            className="w-full border-b border-[#E2E6EF] bg-transparent py-1.5 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8] focus:border-[#0F172A] sm:text-[14px]"
                          />
                        </div>

                        <div className="flex items-start gap-2.5 rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] p-3 text-[12px] leading-[1.45] text-[#475569]">
                          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#94A3B8]" />
                          <p>
                            Ads are ranked within each brand by reach, scaling and active runtime. The lower the rank, the stronger the ad is performing.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#ECEFF5] px-4 py-3">
                        <button
                          type="button"
                          onClick={() => {
                            setRankMin(null);
                            setRankMax(null);
                            setRankMinDraft("");
                            setRankMaxDraft("");
                            setVisibleLimit(48);
                            setRankOpen(false);
                          }}
                          className="text-[13px] font-medium text-[#334155] transition-colors hover:text-[#0F172A]"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const parsedMin = parseInt(rankMinDraft, 10);
                            const parsedMax = parseInt(rankMaxDraft, 10);
                            setRankMin(Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : null);
                            setRankMax(Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : null);
                            setVisibleLimit(48);
                            setRankOpen(false);
                          }}
                          className="rounded-xl bg-[#0F172A] px-4 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#1E293B]"
                        >
                          Apply
                        </button>
                      </div>
                    </FlakePopover>
                  </div>

                  {/* Filters Popover (Format, bordered pill matching Shops) */}
                  <div className="relative">
                    <button
                      ref={filtersTriggerRef}
                      type="button"
                      onClick={() => {
                        setRankOpen(false);
                        setFiltersOpen((v) => !v);
                      }}
                      className={`inline-flex w-full items-center justify-between gap-1.5 rounded-xl border bg-white px-3 py-2 text-[13px] font-medium transition-colors lg:w-auto lg:text-xs ${
                        activeFilterCount > 0 || filtersOpen
                          ? "border-[#CBD5E1] text-[#0F172A]"
                          : "border-[#E6E9F0] text-[#334155] hover:border-[#CBD5E1]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ListFilter className="h-3.5 w-3.5 text-[#475569]" />
                        <span>Filters</span>
                        {activeFilterCount > 0 && (
                          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#0F172A] px-1 font-mono-num text-[10px] font-bold text-white">
                            {activeFilterCount}
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-[#64748B] transition-transform duration-150 ${
                          filtersOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    <FlakePopover
                      open={filtersOpen}
                      onOpenChange={setFiltersOpen}
                      anchorRef={filtersTriggerRef}
                      align="right"
                      width={330}
                      maxHeight={480}
                    >
                      <div className="workspace-scroll space-y-3.5 overflow-y-auto overscroll-contain p-3.5">
                        {/* Format */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Format
                          </p>
                          <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#F3F4F6] p-1 text-[11.5px] font-medium">
                            {(
                              [
                                { id: "all", label: "Alle" },
                                { id: "video", label: "Video" },
                                { id: "image", label: "Image" },
                                { id: "carousel", label: "Carousel" },
                              ] as const
                            ).map((fmt) => (
                              <button
                                key={fmt.id}
                                type="button"
                                onClick={() => {
                                  setMediaFilter(fmt.id);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg py-1 transition-all ${
                                  mediaFilter === fmt.id
                                    ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                                    : "text-[#64748B] hover:text-[#0F172A]"
                                }`}
                              >
                                {fmt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Platform */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Platform
                          </p>
                          <div className="flex flex-wrap gap-1.5 text-[11.5px] font-medium">
                            {[
                              { id: "all", label: "Alle" },
                              { id: "Facebook", label: "Facebook" },
                              { id: "Instagram", label: "Instagram" },
                              { id: "Messenger", label: "Messenger" },
                              { id: "Threads", label: "Threads" },
                            ].map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setPlatformFilter(p.id);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg border px-2.5 py-1 transition-colors ${
                                  platformFilter === p.id
                                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                                    : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                }`}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Min. Real Reach */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Min. Reach (Meta)
                          </p>
                          <div className="grid grid-cols-5 gap-1 rounded-xl bg-[#F3F4F6] p-1 text-[11.5px] font-medium">
                            {(
                              [
                                { id: "all", label: "Alle" },
                                { id: "10k", label: "10K+" },
                                { id: "50k", label: "50K+" },
                                { id: "100k", label: "100K+" },
                                { id: "500k", label: "500K+" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setMinReachFilter(opt.id);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg py-1 transition-all ${
                                  minReachFilter === opt.id
                                    ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                                    : "text-[#64748B] hover:text-[#0F172A]"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Målgruppe: Køn */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Målgruppe · Køn
                          </p>
                          <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#F3F4F6] p-1 text-[11.5px] font-medium">
                            {(
                              [
                                { id: "all", label: "Alle" },
                                { id: "Women", label: "Kvinder" },
                                { id: "Men", label: "Mænd" },
                                { id: "All", label: "Begge" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setGenderFilter(opt.id);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg py-1 transition-all ${
                                  genderFilter === opt.id
                                    ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                                    : "text-[#64748B] hover:text-[#0F172A]"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Målgruppe: Aldersgruppe */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Målgruppe · Aldersgruppe
                          </p>
                          <div className="grid grid-cols-3 gap-1.5 text-[11.5px] font-medium">
                            {(
                              [
                                { id: "all", label: "Alle aldre" },
                                { id: "18-24", label: "18–24" },
                                { id: "25-34", label: "25–34" },
                                { id: "35-44", label: "35–44" },
                                { id: "45-54", label: "45–54" },
                                { id: "55+", label: "55+" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setAgeFilter(opt.id);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg border px-2 py-1 transition-colors ${
                                  ageFilter === opt.id
                                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                                    : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Land (from real Meta targeted / reached countries) */}
                        {availableAdCountries.length > 0 && (
                          <div>
                            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                              Land (Reach)
                            </p>
                            <div className="flex flex-wrap gap-1.5 text-[11.5px] font-medium">
                              <button
                                type="button"
                                onClick={() => {
                                  setCountryFilter("all");
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg border px-2.5 py-1 transition-colors ${
                                  countryFilter === "all"
                                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                                    : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                }`}
                              >
                                Alle
                              </button>
                              {availableAdCountries.map((c) => (
                                <button
                                  key={c.code}
                                  type="button"
                                  onClick={() => {
                                    setCountryFilter(c.code);
                                    setVisibleLimit(48);
                                  }}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 transition-colors ${
                                    countryFilter === c.code
                                      ? "border-[#0F172A] bg-[#0F172A] text-white"
                                      : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                  }`}
                                >
                                  <span>{c.flag}</span>
                                  <span>{c.code}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Creative Format (AI Enrichment) */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Creative Format
                          </p>
                          <div className="flex flex-wrap gap-1.5 text-[11.5px] font-medium">
                            {[
                              "all",
                              "UGC",
                              "AI UGC",
                              "AI Drama",
                              "Claymation",
                              "Pixar / 3D Animation",
                              "Cartoon",
                              "Realistic AI",
                              "Founder Ad",
                              "Offer Ad",
                              "Product Demo",
                              "Before & After",
                              "Us vs Them",
                            ].map((fmt) => (
                              <button
                                key={fmt}
                                type="button"
                                onClick={() => {
                                  setCreativeFormatFilter(fmt);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg border px-2.5 py-1 transition-colors ${
                                  creativeFormatFilter === fmt
                                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                                    : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                }`}
                              >
                                {fmt === "all" ? "Alle" : fmt}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Funnel Stage (AI Enrichment) */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Funnel Stage
                          </p>
                          <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#F3F4F6] p-1 text-[11.5px] font-medium">
                            {(
                              [
                                { id: "all", label: "Alle" },
                                { id: "TOF", label: "Top (TOF)" },
                                { id: "MOF", label: "Mid (MOF)" },
                                { id: "BOF", label: "Bot (BOF)" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setFunnelFilter(opt.id);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg py-1 transition-all ${
                                  funnelFilter === opt.id
                                    ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                                    : "text-[#64748B] hover:text-[#0F172A]"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Awareness Level (AI Enrichment) */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Awareness Level
                          </p>
                          <div className="flex flex-wrap gap-1.5 text-[11.5px] font-medium">
                            {[
                              "all",
                              "Unaware",
                              "Problem Aware",
                              "Solution Aware",
                              "Product Aware",
                              "Most Aware",
                            ].map((lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                onClick={() => {
                                  setAwarenessFilter(lvl);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg border px-2.5 py-1 transition-colors ${
                                  awarenessFilter === lvl
                                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                                    : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                }`}
                              >
                                {lvl === "all" ? "Alle" : lvl}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Seasonal Sale Tags */}
                        <div>
                          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                            Seasonal Sales
                          </p>
                          <div className="flex flex-wrap gap-1.5 text-[11.5px] font-medium">
                            {["all", "any", ...SEASONAL_SALE_TAGS].map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => {
                                  setSeasonalSaleFilter(tag);
                                  setVisibleLimit(48);
                                }}
                                className={`rounded-lg border px-2.5 py-1 transition-colors ${
                                  seasonalSaleFilter === tag
                                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                                    : "border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
                                }`}
                              >
                                {tag === "all"
                                  ? "Alle"
                                  : tag === "any"
                                    ? "Alle seasonal sales"
                                    : tag}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Scaled Ads Toggle */}
                        <div className="flex items-center justify-between rounded-xl border border-[#ECEFF5] bg-[#FAFBFD] px-3 py-2">
                          <div>
                            <p className="text-[12px] font-semibold text-[#0F172A]">
                              Kun skalerede ads
                            </p>
                            <p className="text-[10.5px] text-[#64748B]">
                              3+ aktive duplikater
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={scaledOnly}
                            onClick={() => {
                              setScaledOnly((v) => !v);
                              setVisibleLimit(48);
                            }}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                              scaledOnly ? "bg-[#0027eb]" : "bg-[#CBD5E1]"
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                scaledOnly ? "translate-x-[18px]" : "translate-x-[3px]"
                              }`}
                            />
                          </button>
                        </div>

                        {activeFilterCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setMediaFilter("all");
                              setCreativeFormatFilter("all");
                              setFunnelFilter("all");
                              setAwarenessFilter("all");
                              setSeasonalSaleFilter("all");
                              setPlatformFilter("all");
                              setCountryFilter("all");
                              setGenderFilter("all");
                              setAgeFilter("all");
                              setMinReachFilter("all");
                              setScaledOnly(false);
                              setVisibleLimit(48);
                            }}
                            className="w-full rounded-xl border border-[#E6E9F0] py-1.5 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                          >
                            Nulstil filtre
                          </button>
                        )}
                      </div>
                    </FlakePopover>
                  </div>

                  {/* Sort (clean full-width row on mobile, compact right pill on desktop) */}
                  <div className="col-span-2 lg:col-span-1">
                    <FlakeSelect
                      ariaLabel="Sortér"
                      value={sortBy}
                      onChange={(val) => setSortBy(val as SortOption)}
                      options={sortSelectOptions}
                      icon={<ArrowUpDown className="h-3.5 w-3.5 text-[#475569]" />}
                      variant="bordered"
                      align="right"
                      menuWidth={210}
                      isActive={sortBy !== "top"}
                      triggerClassName="font-semibold text-[#0F172A]"
                    />
                  </div>

                  {hasAnyAdsFilter && (
                    <button
                      type="button"
                      data-no-glass="true"
                      onClick={resetAllAdsFilters}
                      className="col-span-2 inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] lg:col-span-1 lg:py-2"
                    >
                      <X className="h-3.5 w-3.5" />
                      Nulstil filtre
                    </button>
                  )}
                </div>
              </div>

              {/* KONVERT-STYLE 4-COLUMN HORIZONTAL MASONRY FEED */}
              <div className="grid grid-cols-1 items-start gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {exploreMasonryColumns.map((col, colIdx) => (
                  <div key={colIdx} className="flex flex-col gap-3.5">
                    {col.map(({ ad, idx }) => (
                      <AdCard
                        key={ad.id}
                        ad={ad}
                        boards={boards}
                        rank={idx < 3 ? idx + 1 : undefined}
                        onOpen={handleOpenAd}
                        onToggleBoard={handleToggleBoard}
                        onOpenBrand={openShopAnalytics}
                      />
                    ))}
                  </div>
                ))}
              </div>

              {/* Seamless Infinite Scroll Sentinel (triggers ~3 screens ahead so user never hits a wall) */}
              {visibleAds.length > visibleLimit && (
                <div
                  ref={loadMoreRef}
                  className="h-8 w-full"
                  aria-hidden="true"
                />
              )}

              {visibleAds.length === 0 && (
                <div className="py-16 text-center">
                  <p className="font-display text-sm font-bold text-[#0F172A]">
                    Ingen annoncer matcher dit filter
                  </p>
                  <p className="mt-1 text-xs text-[#64748B]">
                    Prøv at skifte marked, format eller ryd søgefeltet.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* =================================================================
              VIEW 3: FOLDERS
             ================================================================= */}
          {view === "folders" && (
            <div className="animate-view-in">
              <CollectionsView
                boards={boards}
                ads={ads}
                brands={brands}
                selectedFolderId={selectedFolderId}
                onSelectFolder={(id) =>
                  navigateWithSkeleton(() => setSelectedFolderId(id))
                }
                onCreateBoard={handleCreateBoard}
                onUpdateBoard={handleUpdateBoard}
                onDeleteBoard={handleDeleteBoard}
                onOpenShop={openShopAnalytics}
                onOpenAd={(ad) => setActiveAdId(ad.id)}
                onToggleBoard={handleToggleBoard}
                onAddCustomAd={handleAddCustomAd}
              />
            </div>
          )}

          {/* =================================================================
              VIEW 4: MESSAGES (TEAM DM INBOX)
             ================================================================= */}
          {view === "messages" && (
            <div className="animate-view-in">
              <MessagesView
                ads={dedupedAds}
                brands={brands}
                onOpenAd={handleOpenAd}
                onOpenShop={openShopAnalytics}
                onUnreadCountChange={setUnreadDmCount}
                onToast={showToast}
              />
            </div>
          )}

          {/* =================================================================
              VIEW 5: MOBILE PROFILE
             ================================================================= */}
          {view === "profile" && (
            <MobileProfileView
              likedCount={
                ads.filter(
                  (a) => a.is_favorite || a.board_ids.includes(LIKES_FOLDER_ID)
                ).length
              }
              foldersCount={boards.length}
              shopsCount={brands.length}
              mcpConfigured={initialStatus.mcp}
              onOpenLikes={() =>
                navigateWithSkeleton(() => {
                  setSelectedShopId(null);
                  setSelectedFolderId(LIKES_FOLDER_ID);
                  setView("folders");
                })
              }
              onOpenFolders={() =>
                navigateWithSkeleton(() => {
                  setSelectedShopId(null);
                  setSelectedFolderId(null);
                  setView("folders");
                })
              }
              onOpenShops={() =>
                navigateWithSkeleton(() => {
                  setSelectedShopId(null);
                  setSelectedFolderId(null);
                  setView("shops");
                })
              }
              onOpenMcp={() => setMcpModalOpen(true)}
            />
          )}
            </>
          )}
        </main>
      </div>
    </div>

      {/* =====================================================================
          INSTAGRAM-STYLE FLOATING BLUR MOBILE MENU BAR
         ===================================================================== */}
      <MobileBottomNav
        activeView={view}
        reelsOpen={reelsOpen}
        unreadDmCount={unreadDmCount}
        userAvatarUrl={navUser.avatarUrl}
        userInitials={navUser.initials}
        onSelect={(target: MobileNavTarget) => {
          if (target === "reels") {
            setReelsOpen(true);
            return;
          }
          setReelsOpen(false);
          navigateWithSkeleton(() => {
            setView(target);
            setSelectedShopId(null);
            if (target !== "folders") setSelectedFolderId(null);
            scrollWorkspaceToTop(true);
          });
        }}
      />

      {/* INSTAGRAM REELS / SHORTS VERTICAL AD PLAYER */}
      {reelsOpen && (
        <AdReelsView
          ads={visibleAds.some(isReelEligibleAd) ? visibleAds : paidAds}
          brands={brands}
          boards={boards}
          rankIndex={adRankIndex}
          isPausedByModal={Boolean(activeAdId) || Boolean(shareTarget)}
          onClose={() => setReelsOpen(false)}
          onOpenAd={handleOpenAd}
          onOpenBrand={(brandId) => {
            setReelsOpen(false);
            openShopAnalytics(brandId);
          }}
          onUpdateAd={handleUpdateAd}
          onToggleFavorite={handleToggleFavorite}
          onToggleBoard={handleToggleBoard}
          onCreateBoard={handleCreateBoard}
          onToast={showToast}
        />
      )}

      {/* AD DETAIL SHEET */}
      <AdDetailSheet
        ad={activeAd}
        rankMeta={activeAd ? adRankIndex.get(activeAd.id) : undefined}
        adsList={
          selectedShop
            ? dedupedAds.filter((a) => a.brand_id === selectedShop.id)
            : view === "folders" && selectedFolderId
              ? ads.filter((a) => a.board_ids.includes(selectedFolderId))
              : visibleAds
        }
        boards={boards}
        onClose={() => setActiveAdId(null)}
        onSelectAd={(id) => setActiveAdId(id)}
        onUpdateAd={handleUpdateAd}
        onDeleteAd={handleDeleteAd}
        onToggleBoard={handleToggleBoard}
        onOpenBrand={openShopAnalytics}
        onShareAd={(item) => setShareTarget({ ad: item })}
      />

      {/* DM SHARE SHEET (FROM AD INSPECT OR BRAND ANALYTICS) */}
      <ShareToColleagueSheet
        open={Boolean(shareTarget)}
        ad={shareTarget?.ad}
        brand={shareTarget?.brand}
        theme="light"
        onClose={() => setShareTarget(null)}
        onSent={(name) => showToast(`Sendt til ${name}`)}
      />

      {/* MCP SERVER MODAL */}
      <McpModal
        open={mcpModalOpen}
        onClose={() => setMcpModalOpen(false)}
        mcpConfigured={initialStatus.mcp}
      />
    </>
  );
}
