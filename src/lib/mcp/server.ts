import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { getConnectorStatus, getSupabaseServerClient } from "@/lib/supabase";
import { analyzeAdLocally, classifyFunnelType } from "@/lib/ad-analyzer";
import { buildAdRankIndex } from "@/lib/ad-ranking";
import {
  analyzeShopOfferStrategy,
  estimateShopRevenueSummary,
  getAdSpendDkk,
  summarizeAdAudience,
  summarizeAdsAudience,
} from "@/lib/audience-insights";
import { auditLandingPage } from "@/lib/lp-auditor";
import { transcribeAdVideo } from "@/lib/video-transcriber";
import { scoutBrand } from "@/lib/brand-scouter";
import { importAdsFromUrls } from "@/lib/ad-importer";
import { dedupeAds, getActiveDays, isDedicatedLandingPage } from "@/lib/url-parser";
import {
  ensureCustomMediaBrand,
  invalidateMcpCache,
  isCustomMediaAd,
  loadAdByIdOrExternalId,
  loadAdsForBrand,
  loadAllAds,
  loadAllBrands,
  loadFolders,
  resolveBrand,
  resolveFolder,
  searchAndRankAds,
  serializeAdSummary,
  serializeBrandDetail,
  serializeBrandSummary,
  toAdRow,
  toBrandRow,
  toFolderRow,
} from "@/lib/mcp/data";
import { getMcpResourceCspDomains, toMcpSafeImageUrl } from "@/lib/mcp/media";
import { FLAKE_MCP_APP_HTML } from "@/lib/mcp/ui-bundle.generated";
import type { Ad, Board } from "@/lib/types";
import type { FlakeViewPayload, McpAdDetail, McpFolder } from "@/mcp-app/types";

const FLAKE_UI_RESOURCE_URI = "ui://flake/app.html";

const FLAKE_ICON_SVG_DATA_URI =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="14" fill="#0027eb"/><path d="M32 11v42M13.8 21.5l36.4 21M50.2 21.5l-36.4 21" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round"/></svg>`,
    "utf8"
  ).toString("base64");

function enrichFolders(folders: Board[], ads: Ad[], baseOrigin: string): McpFolder[] {
  return folders.map((f) => {
    const saved = ads.filter((a) => (a.board_ids || []).includes(f.id));
    return {
      ...f,
      saved_ads_count: saved.length,
      preview_ads: saved.slice(0, 3).map((a) => ({
        id: a.id,
        brand_name: a.brand_name,
        media_type: a.media_type,
        headline: a.headline,
        thumbnail_url: toMcpSafeImageUrl(a.thumbnail_url || a.fallback_image_url, baseOrigin),
      })),
    };
  });
}

function appViewResult(
  summaryText: string,
  payload: FlakeViewPayload,
  isError = false
) {
  return {
    content: [
      {
        type: "text" as const,
        text: summaryText,
      },
    ],
    structuredContent: payload as unknown as Record<string, unknown>,
    ...(isError ? { isError: true } : {}),
  };
}

export function createFlakeMcpServer(baseOrigin: string): McpServer {
  const errorViewResult = (error: string, tool?: string) =>
    appViewResult(
      `Error${tool ? ` (${tool})` : ""}: ${error}`,
      { view: "error", app_url: baseOrigin, error, tool },
      true
    );

  const server = new McpServer({
    name: "Flake",
    title: "Flake",
    version: "2.0.0",
    description:
      "E-commerce Shops & Meta Ad Intelligence with interactive MCP Apps artifacts",
    websiteUrl: baseOrigin,
    icons: [
      {
        src: FLAKE_ICON_SVG_DATA_URI,
        mimeType: "image/svg+xml",
        sizes: ["any"],
      },
      {
        src: `${baseOrigin}/icons/icon-192.png`,
        mimeType: "image/png",
        sizes: ["192x192"],
        theme: "light",
      },
      {
        src: `${baseOrigin}/icons/icon-192.png`,
        mimeType: "image/png",
        sizes: ["192x192"],
        theme: "dark",
      },
      {
        src: `${baseOrigin}/icons/icon-512.png`,
        mimeType: "image/png",
        sizes: ["512x512"],
      },
    ],
  });

  const uiResourceMeta = {
    csp: {
      resourceDomains: getMcpResourceCspDomains(baseOrigin),
    },
    prefersBorder: true,
  };

  // =========================================================================
  // UI RESOURCE (SEP-1865 MCP App)
  // =========================================================================
  registerAppResource(
    server,
    "Flake Interactive Workspace",
    FLAKE_UI_RESOURCE_URI,
    {
      description:
        "Interactive Flake UI bundle rendering shops, winning Meta ads, video players, hooks, landing pages, comparisons, folders, and live actions inside chat.",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: uiResourceMeta },
    },
    async () => ({
      contents: [
        {
          uri: FLAKE_UI_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: FLAKE_MCP_APP_HTML,
          _meta: { ui: uiResourceMeta },
        },
      ],
    })
  );

  // Helper to build overview/workspace payload
  async function buildOverviewData(marketFilter?: "ALL" | "DK" | "US") {
    const [brands, rawAds, folders] = await Promise.all([
      loadAllBrands(),
      loadAllAds(),
      loadFolders(),
    ]);
    const allCleanAds = dedupeAds(rawAds).filter((a) => !isCustomMediaAd(a));
    const filteredBrands =
      marketFilter === "DK"
        ? brands.filter((b) => b.market === "DK")
        : marketFilter === "US"
          ? brands.filter((b) => b.market !== "DK")
          : brands;
    const ads =
      marketFilter === "DK"
        ? allCleanAds.filter((a) => a.market === "DK")
        : marketFilter === "US"
          ? allCleanAds.filter((a) => a.market !== "DK")
          : allCleanAds;

    const dkBrands = brands.filter((b) => b.market === "DK");
    const usBrands = brands.filter((b) => b.market !== "DK");
    const dkAds = allCleanAds.filter((a) => a.market === "DK");
    const usAds = allCleanAds.filter((a) => a.market !== "DK");

    const byFormat = {
      video: ads.filter((a) => a.media_type === "video").length,
      image: ads.filter((a) => a.media_type === "image").length,
      carousel: ads.filter((a) => a.media_type === "carousel").length,
      with_transcript: ads.filter((a) => Boolean(a.ai_transcript?.trim())).length,
      with_dedicated_lp: ads.filter((a) =>
        isDedicatedLandingPage(a.landing_page_path, a.landing_page_url)
      ).length,
    };

    const topShops = [...filteredBrands]
      .sort((a, b) => (b.active_ads_count || 0) - (a.active_ads_count || 0))
      .slice(0, 10)
      .map((b) => serializeBrandSummary(b, baseOrigin));

    const enrichedFolders = enrichFolders(folders, rawAds, baseOrigin);
    const rankedRes = await searchAndRankAds({
      market: marketFilter || "ALL",
      sort_by: "top",
      limit: 6,
      baseOrigin,
    });

    return {
      connectors: getConnectorStatus() as unknown as Record<string, unknown>,
      totals: {
        shops_total: brands.length,
        shops_dk: dkBrands.length,
        shops_us_global: usBrands.length,
        unique_ads_total: allCleanAds.length,
        unique_ads_dk: dkAds.length,
        unique_ads_us_global: usAds.length,
        folders_total: folders.length,
        by_format: byFormat,
      },
      top_10_shops: topShops,
      folders: enrichedFolders,
      top_ads: rankedRes.items,
    };
  }

  // =========================================================================
  // 1. open_flake_workspace (NEW)
  // =========================================================================
  registerAppTool(
    server,
    "open_flake_workspace",
    {
      title: "Open Flake Workspace",
      description:
        "Opens the interactive Flake E-commerce & Meta Ads intelligence workspace directly in chat. Can open on overview, shops, ads, or folders.",
      inputSchema: {
        initial_tab: z
          .enum(["overview", "shops", "ads", "folders"])
          .optional()
          .describe("Initial view inside the interactive Flake workspace"),
        market: z.enum(["ALL", "DK", "US"]).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: FLAKE_UI_RESOURCE_URI },
        "com.google.antigravity/ui": { entrypoints: [{ type: "sidebar" }] },
      },
    },
    async (args) => {
      const tab = args.initial_tab || "overview";

      if (tab === "shops") {
        let brands = await loadAllBrands();
        if (args.market === "DK") brands = brands.filter((b) => b.market === "DK");
        else if (args.market === "US") brands = brands.filter((b) => b.market !== "DK");
        brands.sort((a, b) => (b.active_ads_count || 0) - (a.active_ads_count || 0));
        const shops = brands.slice(0, 25).map((b) => serializeBrandSummary(b, baseOrigin));
        return appViewResult(
          `Flake Workspace (Shops): ${brands.length} tracked shops${args.market ? ` (${args.market})` : ""}.`,
          {
            view: "shops",
            app_url: baseOrigin,
            total_matched: brands.length,
            returned: shops.length,
            filters: { market: args.market || "ALL", sort_by: "active_ads" },
            shops,
          }
        );
      }

      if (tab === "ads") {
        const [result, folders, allAds] = await Promise.all([
          searchAndRankAds({
            market: args.market || "ALL",
            sort_by: "top",
            limit: 15,
            baseOrigin,
          }),
          loadFolders(),
          loadAllAds(),
        ]);
        return appViewResult(
          `Flake Workspace (Ads): showing top ${result.items.length} of ${result.totalMatched} unique ads.`,
          {
            view: "ads",
            app_url: baseOrigin,
            total_matched: result.totalMatched,
            offset: result.offset,
            limit: result.limit,
            resolved_brand: result.resolvedBrand,
            filters: { market: args.market || "ALL", sort_by: "top" },
            ads: result.items,
            folders: enrichFolders(folders, allAds, baseOrigin),
          }
        );
      }

      if (tab === "folders") {
        const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
        const enriched = enrichFolders(folders, allAds, baseOrigin);
        return appViewResult(
          `Flake Workspace (Mapper): ${enriched.length} swipe-file mapper.`,
          {
            view: "folders",
            app_url: baseOrigin,
            total_folders: enriched.length,
            folders: enriched,
          }
        );
      }

      const overview = await buildOverviewData(args.market);
      return appViewResult(
        `Flake Workspace: ${overview.totals.shops_total} shops (${overview.totals.shops_dk} DK / ${overview.totals.shops_us_global} US), ${overview.totals.unique_ads_total} unikke ads, ${overview.totals.folders_total} mapper.`,
        {
          view: "workspace",
          app_url: baseOrigin,
          initial_tab: tab,
          ...overview,
        }
      );
    }
  );

  // =========================================================================
  // 2. get_catalog_overview
  // =========================================================================
  registerAppTool(
    server,
    "get_catalog_overview",
    {
      title: "Get Catalog Overview",
      description:
        "Returns Flake workspace totals: tracked shops by market (DK/US), unique ads by format, top 10 shops by active ads, winning ad previews, folders, and connector status.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async () => {
      const overview = await buildOverviewData("ALL");
      return appViewResult(
        `Flake Overblik: ${overview.totals.shops_total} shops (${overview.totals.shops_dk} DK, ${overview.totals.shops_us_global} US/Global), ${overview.totals.unique_ads_total} unikke annoncer (${overview.totals.by_format.video} video, ${overview.totals.by_format.image} billede, ${overview.totals.by_format.carousel} karrusel), ${overview.totals.folders_total} mapper.`,
        {
          view: "overview",
          app_url: baseOrigin,
          ...overview,
        }
      );
    }
  );

  // =========================================================================
  // 3. list_shops
  // =========================================================================
  registerAppTool(
    server,
    "list_shops",
    {
      title: "List Tracked Shops",
      description:
        "Filter and sort tracked e-commerce shops by market (DK/US/ALL), search query, pixel, Shopify app, minimum active ads, or monthly visits.",
      inputSchema: {
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        query: z.string().optional().describe("Filter by shop name, domain, or category"),
        pixel: z
          .string()
          .optional()
          .describe("Filter by tracking pixel (e.g. Meta Pixel, Triple Whale)"),
        shopify_app: z
          .string()
          .optional()
          .describe("Filter by installed Shopify app (e.g. Klaviyo, Rebuy)"),
        min_active_ads: z.number().int().min(0).optional(),
        min_monthly_visits: z.number().int().min(0).optional(),
        sort_by: z
          .enum(["active_ads", "monthly_visits", "revenue", "trustpilot", "name"])
          .optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      let brands = await loadAllBrands();

      if (args.market && args.market !== "ALL") {
        if (args.market === "DK") brands = brands.filter((b) => b.market === "DK");
        else if (args.market === "US") brands = brands.filter((b) => b.market !== "DK");
        else brands = brands.filter((b) => b.market === args.market);
      }

      if (args.query?.trim()) {
        const q = args.query.trim().toLowerCase();
        brands = brands.filter(
          (b) =>
            b.name.toLowerCase().includes(q) ||
            b.website_url.toLowerCase().includes(q) ||
            b.category.toLowerCase().includes(q)
        );
      }

      if (args.pixel?.trim()) {
        const p = args.pixel.trim().toLowerCase();
        brands = brands.filter((b) =>
          (b.pixels || []).some((px) => px.toLowerCase().includes(p))
        );
      }

      if (args.shopify_app?.trim()) {
        const app = args.shopify_app.trim().toLowerCase();
        brands = brands.filter((b) =>
          (b.shopify_apps || []).some((a) => a.toLowerCase().includes(app))
        );
      }

      if (typeof args.min_active_ads === "number") {
        brands = brands.filter((b) => (b.active_ads_count || 0) >= args.min_active_ads!);
      }

      if (typeof args.min_monthly_visits === "number") {
        brands = brands.filter((b) => (b.monthly_visits || 0) >= args.min_monthly_visits!);
      }

      const sortBy = args.sort_by || "active_ads";
      brands.sort((a, b) => {
        if (sortBy === "monthly_visits") {
          return (b.monthly_visits || 0) - (a.monthly_visits || 0);
        }
        if (sortBy === "revenue") {
          return (
            estimateShopRevenueSummary(b).monthlyRevenueDkk -
            estimateShopRevenueSummary(a).monthlyRevenueDkk
          );
        }
        if (sortBy === "trustpilot") {
          return (b.trustpilot_score || 0) - (a.trustpilot_score || 0);
        }
        if (sortBy === "name") {
          return a.name.localeCompare(b.name);
        }
        return (b.active_ads_count || 0) - (a.active_ads_count || 0);
      });

      const limit = Math.min(100, Math.max(1, args.limit || 25));
      const shops = brands.slice(0, limit).map((b) => serializeBrandSummary(b, baseOrigin));

      const topNames = shops
        .slice(0, 6)
        .map((s) => `${s.name} (${s.active_ads_count} ads, ${s.formatted_monthly_revenue}/md)`)
        .join(" | ");

      return appViewResult(
        `Fandt ${brands.length} shops (viser ${shops.length}): ${topNames || "ingen match"}.`,
        {
          view: "shops",
          app_url: baseOrigin,
          total_matched: brands.length,
          returned: shops.length,
          filters: {
            market: args.market || "ALL",
            query: args.query,
            pixel: args.pixel,
            shopify_app: args.shopify_app,
            sort_by: sortBy,
          },
          shops,
        }
      );
    }
  );

  // =========================================================================
  // 4. get_shop_intelligence
  // =========================================================================
  registerAppTool(
    server,
    "get_shop_intelligence",
    {
      title: "Get Shop Intelligence Dossier",
      description:
        "Returns the complete intelligence dossier for a brand/shop (by ID, name, or domain): traffic, Tranco rank, Trustpilot, DKK monthly revenue & AOV, pixels, Shopify apps, bestsellers, latest products, hidden sitemap funnels, audience demographics, DTC offer strategy, and top ranked ads.",
      inputSchema: {
        brand: z
          .string()
          .min(1)
          .describe("Brand ID, name (e.g. 'Mellow'), or domain (e.g. 'thenap.dk')"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ brand: brandQuery }) => {
      const brand = await resolveBrand(brandQuery);
      if (!brand) {
        return errorViewResult(
          `Ingen tracked shop matchede "${brandQuery}". Prøv list_shops først.`,
          "get_shop_intelligence"
        );
      }

      const [brandAds, folders, allAds] = await Promise.all([
        loadAdsForBrand(brand.id),
        loadFolders(),
        loadAllAds(),
      ]);
      const detail = serializeBrandDetail(brand, brandAds, baseOrigin);

      return appViewResult(
        `${detail.name} (${detail.website_url}, ${detail.market}): ${detail.active_ads_count} aktive ads, est. ${detail.revenue_estimate.formatted_revenue}/md, AOV ${detail.revenue_estimate.formatted_aov}, offer: ${detail.offer_strategy.primary_stack}.`,
        {
          view: "shop_detail",
          app_url: baseOrigin,
          shop: detail,
          folders: enrichFolders(folders, allAds, baseOrigin),
        }
      );
    }
  );

  // =========================================================================
  // 5. search_ads
  // =========================================================================
  registerAppTool(
    server,
    "search_ads",
    {
      title: "Search & Rank Ads",
      description:
        "Search and filter across all deduplicated Meta Ads in Flake by keyword, brand, market, media format, platform, target country, gender, age bucket, minimum reach, active days, scaled-only (3+ variants), transcript availability, dedicated LP, or folder.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Search across copy, headline, spoken hook, transcript, LP URL, notes"),
        brand: z.string().optional().describe("Brand ID, name, or domain"),
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        media_type: z.enum(["all", "video", "image", "carousel"]).optional(),
        platform: z
          .string()
          .optional()
          .describe("e.g. Facebook, Instagram, Audience Network, Messenger"),
        country: z.string().optional().describe("2-letter country code (e.g. DK, US, SE, DE, GB)"),
        gender: z.enum(["all", "Women", "Men", "All"]).optional(),
        age_bucket: z.enum(["all", "18-24", "25-34", "35-44", "45-54", "55+"]).optional(),
        min_reach: z.number().int().min(0).optional(),
        min_active_days: z.number().int().min(0).optional(),
        scaled_only: z.boolean().optional().describe("Only ads with 3+ duplicated variants"),
        has_transcript: z.boolean().optional(),
        dedicated_lp_only: z.boolean().optional(),
        folder_id: z.string().optional(),
        sort_by: z.enum(["top", "reach", "longest", "duplicated", "newest"]).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const [result, folders, allAds] = await Promise.all([
        searchAndRankAds({ ...args, baseOrigin }),
        loadFolders(),
        loadAllAds(),
      ]);

      const preview = result.items
        .slice(0, 4)
        .map((a) => `${a.brand_name}: "${a.headline || a.hook_0_3s || a.id}" (${a.media_type}, ${a.active_days}d)`)
        .join(" | ");

      return appViewResult(
        `Fandt ${result.totalMatched} annoncer (viser ${result.items.length} fra offset ${result.offset}): ${preview || "ingen match"}.`,
        {
          view: "ads",
          app_url: baseOrigin,
          total_matched: result.totalMatched,
          offset: result.offset,
          limit: result.limit,
          resolved_brand: result.resolvedBrand,
          filters: {
            query: args.query,
            brand: args.brand,
            market: args.market || "ALL",
            media_type: args.media_type || "all",
            scaled_only: args.scaled_only,
            dedicated_lp_only: args.dedicated_lp_only,
            sort_by: args.sort_by || "top",
            folder_id: args.folder_id,
          },
          ads: result.items,
          folders: enrichFolders(folders, allAds, baseOrigin),
        }
      );
    }
  );

  // =========================================================================
  // 6. get_winning_ads_leaderboard (NEW)
  // =========================================================================
  registerAppTool(
    server,
    "get_winning_ads_leaderboard",
    {
      title: "Winning Ads Leaderboard",
      description:
        "Returns the highest-ranked winning Meta Ads leaderboard in Flake scored by scaling variants, active runtime, and EU reach / estimated DKK spend.",
      inputSchema: {
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        media_type: z.enum(["all", "video", "image", "carousel"]).optional(),
        min_active_days: z.number().int().min(0).optional(),
        scaled_only: z.boolean().optional(),
        limit: z.number().int().min(1).max(40).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const limit = Math.min(40, Math.max(1, args.limit || 15));
      const [result, folders, allAds] = await Promise.all([
        searchAndRankAds({
          market: args.market || "ALL",
          media_type: args.media_type || "all",
          min_active_days: args.min_active_days,
          scaled_only: args.scaled_only,
          sort_by: "top",
          limit,
          offset: 0,
          baseOrigin,
        }),
        loadFolders(),
        loadAllAds(),
      ]);

      const preview = result.items
        .slice(0, 5)
        .map(
          (a, idx) =>
            `#${idx + 1} ${a.brand_name} (${a.active_days}d, ${a.duplicated_count}x): ${a.headline || a.hook_0_3s || a.id}`
        )
        .join(" | ");

      return appViewResult(
        `Top ${result.items.length} Winning Ads (${args.market || "ALL"}): ${preview}`,
        {
          view: "leaderboard",
          app_url: baseOrigin,
          total_matched: result.totalMatched,
          offset: 0,
          limit,
          resolved_brand: null,
          filters: {
            market: args.market || "ALL",
            media_type: args.media_type || "all",
            scaled_only: args.scaled_only,
            sort_by: "top",
          },
          ads: result.items,
          folders: enrichFolders(folders, allAds, baseOrigin),
        }
      );
    }
  );

  // =========================================================================
  // 7. get_ad_details
  // =========================================================================
  registerAppTool(
    server,
    "get_ad_details",
    {
      title: "Get Ad Details",
      description:
        "Returns full intelligence for a single ad by ad_id or Meta external_ad_id: full copy, video transcript, 0-3s spoken hook, local creative analysis, audience reach breakdown, brand rank & impressions, DKK spend estimate, carousel cards, media URLs, notes, and saved folders.",
      inputSchema: {
        ad_id: z.string().min(1).describe("Internal ad ID or Meta Ad Library external_ad_id"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ ad_id }) => {
      const ad = await loadAdByIdOrExternalId(ad_id);
      if (!ad) {
        return errorViewResult(`Annonce ikke fundet for ID "${ad_id}".`, "get_ad_details");
      }

      const [brand, brandAds, folders, allAds] = await Promise.all([
        resolveBrand(ad.brand_id),
        loadAdsForBrand(ad.brand_id),
        loadFolders(),
        loadAllAds(),
      ]);

      const rankIndex = buildAdRankIndex(
        brandAds.length > 0 ? brandAds : [ad],
        brand ? [brand] : []
      );
      const rank = rankIndex.get(ad.id);
      const activeDays = getActiveDays(ad.started_running_at);
      const spend = getAdSpendDkk(ad, activeDays);
      const localAnalysis = analyzeAdLocally(ad);
      const audience = summarizeAdAudience(ad);
      const folderMap = new Map(folders.map((f) => [f.id, f.name]));

      const safeThumb =
        toMcpSafeImageUrl(ad.thumbnail_url || ad.fallback_image_url, baseOrigin) || "";
      const safeMediaUrl =
        ad.media_type === "video"
          ? ad.media_url
          : toMcpSafeImageUrl(ad.media_url, baseOrigin) || safeThumb;

      const safeCarousel = Array.isArray(ad.carousel_cards)
        ? ad.carousel_cards.map((card) => {
            const cThumb = toMcpSafeImageUrl(card.thumbnail_url, baseOrigin) || safeThumb;
            const cMedia =
              card.media_type === "video"
                ? card.media_url
                : toMcpSafeImageUrl(card.media_url, baseOrigin) || cThumb;
            return {
              ...card,
              thumbnail_url: cThumb,
              media_url: cMedia,
            };
          })
        : null;

      const adDetail: McpAdDetail = {
        id: ad.id,
        external_ad_id: ad.external_ad_id || null,
        brand_id: ad.brand_id,
        brand_name: ad.brand_name,
        brand_handle: ad.brand_handle,
        brand_logo_url:
          toMcpSafeImageUrl(ad.brand_logo_url || brand?.logo_url, baseOrigin) || null,
        market: ad.market,
        source_type: ad.source_type,
        source_url: ad.source_url,
        media_type: ad.media_type,
        display_format: ad.display_format || null,
        aspect_ratio: ad.aspect_ratio,
        duration_seconds: ad.duration_seconds ?? null,
        media_url: safeMediaUrl,
        audio_url: ad.audio_url || null,
        thumbnail_url: safeThumb,
        carousel_cards: safeCarousel,
        headline: ad.headline,
        primary_text: ad.primary_text,
        link_description: ad.link_description || null,
        cta_text: ad.cta_text,
        landing_page_url: ad.landing_page_url,
        landing_page_path: ad.landing_page_path || null,
        is_dedicated_lp: isDedicatedLandingPage(ad.landing_page_path, ad.landing_page_url),
        is_active: ad.is_active,
        started_running_at: ad.started_running_at,
        active_days: activeDays,
        duplicated_count: ad.duplicated_count || 1,
        platforms: ad.platforms,
        ranking: rank || null,
        spend_dkk: spend,
        transcript: ad.ai_transcript || null,
        hook_0_3s: ad.ai_hook_verbal || ad.extracted_hook || null,
        creative_analysis: localAnalysis,
        audience: audience.hasData
          ? {
              headline: audience.headline,
              totalReach: audience.totalReach,
              femalePct: audience.femalePct,
              malePct: audience.malePct,
              coreAgeSpan: audience.coreAgeSpan,
              countries: audience.countries,
            }
          : null,
        tags: ad.tags || [],
        user_notes: ad.user_notes || "",
        is_favorite: Boolean(ad.is_favorite),
        folders: (ad.board_ids || []).map((id) => ({
          id,
          name: folderMap.get(id) || id,
        })),
        all_folders: enrichFolders(folders, allAds, baseOrigin),
      };

      return appViewResult(
        `Ad ${ad.id} (${ad.brand_name}, ${ad.media_type}): "${ad.headline || ad.primary_text.slice(0, 70)}", aktiv ${activeDays}d, ${ad.duplicated_count || 1} varianter${spend ? `, est. spend ${spend.formattedTotal}` : ""}.`,
        {
          view: "ad_detail",
          app_url: baseOrigin,
          ad: adDetail,
        }
      );
    }
  );

  // =========================================================================
  // 8. get_shop_hooks_and_funnels
  // =========================================================================
  registerAppTool(
    server,
    "get_shop_hooks_and_funnels",
    {
      title: "Get Hooks & Landing Page Funnels",
      description:
        "Extracts spoken 0-3s video hooks, top headlines, dedicated ad landing pages (with active ad counts & funnel classification), and hidden Shopify sitemap funnels for a specific shop or across a market.",
      inputSchema: {
        brand: z
          .string()
          .optional()
          .describe("Brand ID, name, or domain (omit to scan market-wide)"),
        market: z.enum(["ALL", "DK", "US"]).optional(),
        limit: z.number().int().min(1).max(60).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ brand: brandQuery, market, limit = 25 }) => {
      let targetBrand = null;
      let ads: Ad[];

      if (brandQuery?.trim()) {
        targetBrand = await resolveBrand(brandQuery);
        if (!targetBrand) {
          return errorViewResult(
            `Shop ikke fundet: "${brandQuery}"`,
            "get_shop_hooks_and_funnels"
          );
        }
        ads = await loadAdsForBrand(targetBrand.id);
      } else {
        const raw = await loadAllAds();
        ads = dedupeAds(raw).filter((a) => !isCustomMediaAd(a));
        if (market === "DK") ads = ads.filter((a) => a.market === "DK");
        else if (market === "US") ads = ads.filter((a) => a.market !== "DK");
      }

      const brands = targetBrand ? [targetBrand] : await loadAllBrands();
      const rankIndex = buildAdRankIndex(ads, brands);

      const spokenHooks = ads
        .filter((a) => Boolean((a.ai_hook_verbal || a.extracted_hook || "").trim()))
        .sort(
          (a, b) =>
            (rankIndex.get(b.id)?.winnerScore || 0) -
            (rankIndex.get(a.id)?.winnerScore || 0)
        )
        .slice(0, limit)
        .map((a) => ({
          ad_id: a.id,
          brand_name: a.brand_name,
          hook: (a.ai_hook_verbal || a.extracted_hook || "").trim(),
          active_days: getActiveDays(a.started_running_at),
          duplicated_count: a.duplicated_count || 1,
          brand_rank: rankIndex.get(a.id)?.brandRank ?? null,
          media_type: a.media_type,
        }));

      const lpGroups = new Map<
        string,
        {
          url: string;
          path: string;
          funnel_type: string;
          ads_count: number;
          total_variants: number;
          sample_ad_ids: string[];
          brands: Set<string>;
        }
      >();

      for (const ad of ads) {
        if (!ad.landing_page_url) continue;
        if (!isDedicatedLandingPage(ad.landing_page_path, ad.landing_page_url)) continue;
        const cleanUrl = ad.landing_page_url.split("?")[0];
        let lpPath = ad.landing_page_path || "/";
        try {
          lpPath = new URL(cleanUrl).pathname || "/";
        } catch {
          // keep fallback
        }
        const key = cleanUrl.toLowerCase();
        const cur = lpGroups.get(key) || {
          url: cleanUrl,
          path: lpPath,
          funnel_type: classifyFunnelType(cleanUrl, lpPath),
          ads_count: 0,
          total_variants: 0,
          sample_ad_ids: [],
          brands: new Set<string>(),
        };
        cur.ads_count += 1;
        cur.total_variants += ad.duplicated_count || 1;
        cur.brands.add(ad.brand_name);
        if (cur.sample_ad_ids.length < 3) cur.sample_ad_ids.push(ad.id);
        lpGroups.set(key, cur);
      }

      const dedicatedLandingPages = Array.from(lpGroups.values())
        .sort((a, b) => b.total_variants - a.total_variants || b.ads_count - a.ads_count)
        .slice(0, limit)
        .map((g) => ({
          url: g.url,
          path: g.path,
          funnel_type: g.funnel_type,
          ads_count: g.ads_count,
          total_variants: g.total_variants,
          brands: Array.from(g.brands),
          sample_ad_ids: g.sample_ad_ids,
        }));

      const sitemapFunnels = targetBrand
        ? (targetBrand.discovered_landing_pages || []).slice(0, 30)
        : undefined;

      return appViewResult(
        `Hooks & Funnels (${targetBrand ? targetBrand.name : market || "ALL"}): ${spokenHooks.length} 0-3s spoken hooks og ${dedicatedLandingPages.length} dedikerede landing pages fundet blandt ${ads.length} ads.`,
        {
          view: "hooks_funnels",
          app_url: baseOrigin,
          scope: targetBrand
            ? { brand_id: targetBrand.id, brand_name: targetBrand.name }
            : { market: market || "ALL" },
          total_ads_scanned: ads.length,
          spoken_hooks: spokenHooks,
          dedicated_landing_pages: dedicatedLandingPages,
          discovered_sitemap_funnels: sitemapFunnels,
        }
      );
    }
  );

  // =========================================================================
  // 9. compare_shops
  // =========================================================================
  registerAppTool(
    server,
    "compare_shops",
    {
      title: "Compare Shops Side-by-Side",
      description:
        "Benchmarks 2 to 5 tracked shops across active ads, traffic, DKK monthly revenue & AOV, Trustpilot, media mix, offer strategy, core audience, and shared vs unique tech stack.",
      inputSchema: {
        brands: z
          .array(z.string().min(1))
          .min(2)
          .max(5)
          .describe("List of 2-5 brand names, domains, or IDs to compare"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ brands: brandQueries }) => {
      const resolved = await Promise.all(brandQueries.map((q) => resolveBrand(q)));
      const missing = brandQueries.filter((_, idx) => !resolved[idx]);
      if (missing.length > 0) {
        return errorViewResult(
          `Kunne ikke finde følgende shop(s): ${missing.join(", ")}`,
          "compare_shops"
        );
      }

      const validBrands = resolved.filter((b): b is NonNullable<typeof b> => Boolean(b));
      const adsLists = await Promise.all(validBrands.map((b) => loadAdsForBrand(b.id)));

      const comparisons = validBrands.map((b, idx) => {
        const bAds = adsLists[idx];
        const rev = estimateShopRevenueSummary(b, bAds);
        const audience = summarizeAdsAudience(bAds);
        const offers = analyzeShopOfferStrategy(b, bAds);
        return {
          id: b.id,
          name: b.name,
          website_url: b.website_url,
          logo_url: toMcpSafeImageUrl(b.logo_url, baseOrigin) || null,
          market: b.market,
          active_ads_count: b.active_ads_count ?? bAds.length,
          unique_ads_in_db: bAds.length,
          monthly_visits: b.monthly_visits ?? 0,
          est_monthly_revenue_dkk: rev.monthlyRevenueDkk,
          formatted_revenue: rev.formattedRevenue,
          formatted_aov: rev.formattedAov,
          trustpilot_score: b.trustpilot_score ?? null,
          trustpilot_reviews: b.trustpilot_reviews ?? null,
          media_mix: {
            video: bAds.filter((a) => a.media_type === "video").length,
            image: bAds.filter((a) => a.media_type === "image").length,
            carousel: bAds.filter((a) => a.media_type === "carousel").length,
          },
          offer_stack: offers.primaryStack,
          audience_headline: audience.hasData ? audience.headline : null,
          pixels: b.pixels || [],
          shopify_apps: b.shopify_apps || [],
        };
      });

      const appSets = validBrands.map((b) => new Set(b.shopify_apps || []));
      const sharedApps = Array.from(appSets[0]).filter((app) =>
        appSets.every((s) => s.has(app))
      );

      const pixelSets = validBrands.map((b) => new Set(b.pixels || []));
      const sharedPixels = Array.from(pixelSets[0]).filter((px) =>
        pixelSets.every((s) => s.has(px))
      );

      const summary = comparisons
        .map((c) => `${c.name}: ${c.active_ads_count} ads, ${c.formatted_revenue}/md`)
        .join(" vs ");

      return appViewResult(
        `Sammenligning af ${comparisons.length} shops — ${summary}. Fælles apps: ${sharedApps.join(", ") || "ingen"}.`,
        {
          view: "compare",
          app_url: baseOrigin,
          shops: comparisons,
          tech_overlap: {
            shared_pixels: sharedPixels,
            shared_shopify_apps: sharedApps,
          },
        }
      );
    }
  );

  // =========================================================================
  // 10. list_folders
  // =========================================================================
  registerAppTool(
    server,
    "list_folders",
    {
      title: "List Swipe-File Folders",
      description:
        "Lists all user swipe-file folders in Flake with saved ad counts and visual thumbnail previews.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async () => {
      const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
      const enriched = enrichFolders(folders, allAds, baseOrigin);

      return appViewResult(
        `${enriched.length} swipe-file mapper: ${enriched.map((f) => `${f.name} (${f.saved_ads_count ?? 0})`).join(", ") || "ingen endnu"}.`,
        {
          view: "folders",
          app_url: baseOrigin,
          total_folders: enriched.length,
          folders: enriched,
        }
      );
    }
  );

  // =========================================================================
  // 11. get_folder_ads
  // =========================================================================
  registerAppTool(
    server,
    "get_folder_ads",
    {
      title: "Get Ads in Folder",
      description:
        "Lists all ads, uploaded videos, and Instagram Reels saved in a specific folder (by folder_id or folder_name).",
      inputSchema: {
        folder_id: z.string().optional(),
        folder_name: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ folder_id, folder_name, limit = 50 }) => {
      const folder = await resolveFolder(folder_id, folder_name);
      if (!folder) {
        return errorViewResult(
          "Mappe ikke fundet. Brug list_folders for at se tilgængelige mapper.",
          "get_folder_ads"
        );
      }

      const [brands, allAds, folders] = await Promise.all([
        loadAllBrands(),
        loadAllAds(),
        loadFolders(),
      ]);
      const folderAds = dedupeAds(
        allAds.filter((a) => (a.board_ids || []).includes(folder.id))
      );
      const rankIndex = buildAdRankIndex(folderAds, brands);
      const serialized = folderAds
        .slice(0, Math.min(100, limit))
        .map((a) => serializeAdSummary(a, rankIndex.get(a.id), baseOrigin));

      return appViewResult(
        `Mappe "${folder.name}": ${folderAds.length} gemte kreativer (viser ${serialized.length}).`,
        {
          view: "folder_ads",
          app_url: baseOrigin,
          folder: { ...folder, saved_ads_count: folderAds.length },
          total_ads: folderAds.length,
          ads: serialized,
          folders: enrichFolders(folders, allAds, baseOrigin),
        }
      );
    }
  );

  // =========================================================================
  // 12. manage_folder
  // =========================================================================
  registerAppTool(
    server,
    "manage_folder",
    {
      title: "Create, Update, or Delete Folder",
      description:
        "Creates, updates (name/description/accent_color), or deletes a swipe-file folder in Supabase adtrack_folders.",
      inputSchema: {
        action: z.enum(["create", "update", "delete"]),
        folder_id: z.string().optional().describe("Required for update/delete"),
        name: z.string().optional().describe("Folder name (required for create)"),
        description: z.string().optional(),
        accent_color: z.string().optional().describe("Hex color e.g. #0027eb"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const supabase = getSupabaseServerClient();
      if (!supabase) {
        return errorViewResult("Supabase er ikke konfigureret på serveren.", "manage_folder");
      }

      if (args.action === "create") {
        const name = args.name?.trim();
        if (!name) {
          return errorViewResult("name er påkrævet når action='create'.", "manage_folder");
        }
        const folder: Board = {
          id: `folder-${Date.now()}`,
          name,
          description: args.description?.trim() || "Swipe-file folder",
          accent_color: args.accent_color?.trim() || "#0027eb",
          created_at: new Date().toISOString(),
        };
        const { error } = await supabase
          .from("adtrack_folders")
          .upsert(toFolderRow(folder), { onConflict: "id" });
        if (error) return errorViewResult(error.message, "manage_folder");

        invalidateMcpCache();
        const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
        return appViewResult(`Oprettede mappe "${folder.name}" (${folder.id}).`, {
          view: "folder_action",
          app_url: baseOrigin,
          ok: true,
          action: "created",
          folder,
          folders: enrichFolders(folders, allAds, baseOrigin),
        });
      }

      const existing = await resolveFolder(args.folder_id, args.name);
      if (!existing) {
        return errorViewResult("Målmappe ikke fundet.", "manage_folder");
      }

      if (args.action === "delete") {
        const { error } = await supabase
          .from("adtrack_folders")
          .delete()
          .eq("id", existing.id);
        if (error) return errorViewResult(error.message, "manage_folder");

        invalidateMcpCache();
        const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
        return appViewResult(`Slettede mappe "${existing.name}" (${existing.id}).`, {
          view: "folder_action",
          app_url: baseOrigin,
          ok: true,
          action: "deleted",
          folder_id: existing.id,
          folders: enrichFolders(folders, allAds, baseOrigin),
        });
      }

      const updated: Board = {
        ...existing,
        name: args.name?.trim() || existing.name,
        description:
          args.description !== undefined ? args.description : existing.description,
        accent_color: args.accent_color?.trim() || existing.accent_color,
      };
      const { error } = await supabase
        .from("adtrack_folders")
        .upsert(toFolderRow(updated), { onConflict: "id" });
      if (error) return errorViewResult(error.message, "manage_folder");

      invalidateMcpCache();
      const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
      return appViewResult(`Opdaterede mappe "${updated.name}" (${updated.id}).`, {
        view: "folder_action",
        app_url: baseOrigin,
        ok: true,
        action: "updated",
        folder: updated,
        folders: enrichFolders(folders, allAds, baseOrigin),
      });
    }
  );

  // =========================================================================
  // 13. save_ad_to_folder
  // =========================================================================
  registerAppTool(
    server,
    "save_ad_to_folder",
    {
      title: "Save or Remove Ad from Folder",
      description:
        "Adds or removes an ad from a swipe-file folder (updating both board_ids SQL column and payload JSONB), optionally setting user_notes or is_favorite.",
      inputSchema: {
        action: z.enum(["add", "remove"]).default("add"),
        ad_id: z.string().min(1),
        folder_id: z.string().optional(),
        folder_name: z.string().optional(),
        user_notes: z.string().optional(),
        is_favorite: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const supabase = getSupabaseServerClient();
      if (!supabase) {
        return errorViewResult("Supabase er ikke konfigureret på serveren.", "save_ad_to_folder");
      }

      const [ad, folder] = await Promise.all([
        loadAdByIdOrExternalId(args.ad_id),
        resolveFolder(args.folder_id, args.folder_name),
      ]);

      if (!ad) {
        return errorViewResult(`Annonce "${args.ad_id}" ikke fundet.`, "save_ad_to_folder");
      }
      if (!folder) {
        return errorViewResult(
          "Mappe ikke fundet. Angiv gyldig folder_id eller folder_name.",
          "save_ad_to_folder"
        );
      }

      const currentBoards = Array.isArray(ad.board_ids) ? ad.board_ids : [];
      const nextBoards =
        args.action === "add"
          ? Array.from(new Set([...currentBoards, folder.id]))
          : currentBoards.filter((id) => id !== folder.id);

      const updatedAd: Ad = {
        ...ad,
        board_ids: nextBoards,
        user_notes:
          args.user_notes !== undefined ? args.user_notes : ad.user_notes || "",
        is_favorite:
          args.is_favorite !== undefined ? args.is_favorite : Boolean(ad.is_favorite),
      };

      if (isCustomMediaAd(updatedAd)) {
        await ensureCustomMediaBrand();
      }

      const { error } = await supabase
        .from("adtrack_ads")
        .upsert(toAdRow(updatedAd), { onConflict: "id" });

      if (error) return errorViewResult(error.message, "save_ad_to_folder");

      invalidateMcpCache();
      const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);

      return appViewResult(
        args.action === "add"
          ? `Gemte annonce ${updatedAd.id} (${updatedAd.brand_name}) i "${folder.name}".`
          : `Fjernede annonce ${updatedAd.id} fra "${folder.name}".`,
        {
          view: "save_ad_action",
          app_url: baseOrigin,
          ok: true,
          action: args.action,
          ad_id: updatedAd.id,
          ad: serializeAdSummary(updatedAd, undefined, baseOrigin),
          folder: { id: folder.id, name: folder.name },
          board_ids: updatedAd.board_ids,
          folders: enrichFolders(folders, allAds, baseOrigin),
        }
      );
    }
  );

  // =========================================================================
  // 14. update_ad_notes
  // =========================================================================
  registerAppTool(
    server,
    "update_ad_notes",
    {
      title: "Update Ad Notes & Tags",
      description:
        "Updates or appends creative strategist notes (user_notes), tags, and/or favorite state on an ad in Supabase adtrack_ads.",
      inputSchema: {
        ad_id: z.string().min(1),
        user_notes: z.string().optional(),
        append: z.boolean().optional().describe("If true, appends user_notes to existing notes"),
        tags: z.array(z.string()).optional(),
        is_favorite: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const supabase = getSupabaseServerClient();
      if (!supabase) {
        return errorViewResult("Supabase er ikke konfigureret på serveren.", "update_ad_notes");
      }

      const ad = await loadAdByIdOrExternalId(args.ad_id);
      if (!ad) {
        return errorViewResult(`Annonce "${args.ad_id}" ikke fundet.`, "update_ad_notes");
      }

      let nextNotes = ad.user_notes || "";
      if (args.user_notes !== undefined) {
        if (args.append && nextNotes.trim()) {
          nextNotes = `${nextNotes.trim()}\n\n${args.user_notes.trim()}`;
        } else {
          nextNotes = args.user_notes;
        }
      }

      const updatedAd: Ad = {
        ...ad,
        user_notes: nextNotes,
        tags: args.tags !== undefined ? args.tags : ad.tags || [],
        is_favorite:
          args.is_favorite !== undefined ? args.is_favorite : Boolean(ad.is_favorite),
      };

      if (isCustomMediaAd(updatedAd)) {
        await ensureCustomMediaBrand();
      }

      const { error } = await supabase
        .from("adtrack_ads")
        .upsert(toAdRow(updatedAd), { onConflict: "id" });

      if (error) return errorViewResult(error.message, "update_ad_notes");

      invalidateMcpCache();

      return appViewResult(
        `Opdaterede noter & tags på ${updatedAd.id} (${updatedAd.brand_name}).`,
        {
          view: "notes_action",
          app_url: baseOrigin,
          ok: true,
          ad_id: updatedAd.id,
          ad: serializeAdSummary(updatedAd, undefined, baseOrigin),
          user_notes: updatedAd.user_notes || "",
          tags: updatedAd.tags || [],
          is_favorite: Boolean(updatedAd.is_favorite),
        }
      );
    }
  );

  // =========================================================================
  // 15. audit_landing_page
  // =========================================================================
  registerAppTool(
    server,
    "audit_landing_page",
    {
      title: "Audit Live Landing Page",
      description:
        "Inspects a live landing page URL (with automatic Firecrawl bypass on Cloudflare 403/503) and returns HTTP status, response time, title, H1, price/currency, funnel classification, and conversion signals (Trustpilot, reviews, bundles, subscriptions, Klarna, etc.).",
      inputSchema: {
        url: z.string().url().describe("Full https:// landing page URL to audit"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ url }) => {
      const res = await auditLandingPage(url);
      if (!res.ok) return errorViewResult(res.message, "audit_landing_page");

      return appViewResult(
        `LP Audit (${res.audit.httpStatus}, ${res.audit.responseMs}ms, ${res.audit.funnelType}): ${res.audit.title || res.audit.finalUrl} — Signaler: ${res.audit.conversionSignals.join(", ") || "ingen"}.`,
        {
          view: "lp_audit",
          app_url: baseOrigin,
          audit: res.audit,
        }
      );
    }
  );

  // =========================================================================
  // 16. transcribe_ad_video
  // =========================================================================
  registerAppTool(
    server,
    "transcribe_ad_video",
    {
      title: "Transcribe Video Ad",
      description:
        "Transcribes a video ad by ad_id (or direct video_url) using Groq Whisper v3 Turbo / Deepgram Nova-2, extracts the 0-3s spoken hook, and caches both in Supabase adtrack_ads.",
      inputSchema: {
        ad_id: z.string().optional().describe("Existing ad ID in Flake"),
        video_url: z.string().url().optional().describe("Optional direct video URL if not using ad_id"),
        market: z.enum(["DK", "US", "EU", "GLOBAL"]).optional(),
        force: z.boolean().optional().describe("Re-transcribe even if cached transcript exists"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      if (!args.ad_id && !args.video_url) {
        return errorViewResult(
          "Angiv enten ad_id eller video_url.",
          "transcribe_ad_video"
        );
      }

      const result = await transcribeAdVideo({
        adId: args.ad_id,
        videoUrl: args.video_url,
        market: args.market,
        force: args.force,
      });

      if (!result.ok) {
        return errorViewResult(result.message, "transcribe_ad_video");
      }

      if (args.ad_id && !result.cached) {
        invalidateMcpCache();
      }

      const linkedAd = args.ad_id ? await loadAdByIdOrExternalId(args.ad_id) : null;

      return appViewResult(
        `Transskription (${result.provider}${result.cached ? ", cached" : ""}): 0-3s hook: "${result.hook}". Fuld tekst (${result.transcript.length} tegn).`,
        {
          view: "transcript",
          app_url: baseOrigin,
          ad_id: args.ad_id,
          ad: linkedAd ? serializeAdSummary(linkedAd, undefined, baseOrigin) : undefined,
          provider: result.provider,
          cached: result.cached,
          transcript: result.transcript,
          hook: result.hook,
          durationSec: result.durationSec,
        }
      );
    }
  );

  // =========================================================================
  // 17. scout_brand
  // =========================================================================
  registerAppTool(
    server,
    "scout_brand",
    {
      title: "Scout New Brand / Shop",
      description:
        "Live-scouts a brand or e-commerce domain (Shopify products, pixels, apps, Tranco rank, Trustpilot, SimilarTech traffic, and up to 300 active Meta Ads via ScrapeCreators). Optionally saves the brand and ads into Supabase.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Brand name or domain URL (e.g. 'thenap.dk' or 'Cushion Lab')"),
        fetch_ads: z.boolean().optional().default(true),
        market: z.enum(["DK", "US", "EU", "GLOBAL"]).optional(),
        save_to_catalog: z
          .boolean()
          .optional()
          .default(false)
          .describe("Set true to persist the scouted brand and its ads into Supabase"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const scouted = await scoutBrand({
        query: args.query,
        fetchAds: args.fetch_ads,
        market: args.market,
      });

      if (!scouted.ok) {
        return errorViewResult(scouted.error, "scout_brand");
      }

      let savedToSupabase = false;
      if (args.save_to_catalog) {
        const supabase = getSupabaseServerClient();
        if (!supabase) {
          return errorViewResult(
            "Scout lykkedes, men Supabase er ikke konfigureret til at gemme.",
            "scout_brand"
          );
        }

        const { error: bErr } = await supabase
          .from("adtrack_brands")
          .upsert(toBrandRow(scouted.brand), { onConflict: "id" });
        if (bErr) return errorViewResult(bErr.message, "scout_brand");

        const deduped = dedupeAds(scouted.ads);
        for (let i = 0; i < deduped.length; i += 100) {
          const { error: aErr } = await supabase
            .from("adtrack_ads")
            .upsert(deduped.slice(i, i + 100).map(toAdRow), { onConflict: "id" });
          if (aErr) return errorViewResult(aErr.message, "scout_brand");
        }
        savedToSupabase = true;
        invalidateMcpCache();
      }

      const serializedBrand = serializeBrandSummary(scouted.brand, baseOrigin);
      const sampleAds = scouted.ads
        .slice(0, 6)
        .map((a) => serializeAdSummary(a, undefined, baseOrigin));

      return appViewResult(
        `Scouted ${serializedBrand.name} (${serializedBrand.website_url}): ${scouted.discovered.activeAdsCount} aktive ads (${scouted.discovered.adsImported} hentet), ${scouted.discovered.productsFound} produkter, ${scouted.discovered.pixelsFound} pixels${savedToSupabase ? " — GEMT i katalog" : ""}.`,
        {
          view: "scout_result",
          app_url: baseOrigin,
          query: args.query,
          saved_to_catalog: savedToSupabase,
          discovered: scouted.discovered,
          brand: serializedBrand,
          sample_ads: sampleAds,
        }
      );
    }
  );

  // =========================================================================
  // 18. import_ad_link (NEW)
  // =========================================================================
  registerAppTool(
    server,
    "import_ad_link",
    {
      title: "Import Ad or Reel URL",
      description:
        "Imports an Instagram Reel, TikTok video, or Meta Ad Library link into Flake, optionally assigning it to a swipe-file folder and persisting it to Supabase.",
      inputSchema: {
        url: z
          .string()
          .url()
          .describe("Instagram Reel, TikTok, or Meta Ad Library URL to import"),
        folder_id: z.string().optional(),
        folder_name: z.string().optional(),
        save_to_supabase: z.boolean().optional().default(true),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async (args) => {
      const folder =
        args.folder_id || args.folder_name
          ? await resolveFolder(args.folder_id, args.folder_name)
          : null;

      if ((args.folder_id || args.folder_name) && !folder) {
        return errorViewResult(
          "Den valgte mappe blev ikke fundet. Brug list_folders for at se mapper.",
          "import_ad_link"
        );
      }

      const imported = await importAdsFromUrls(
        [args.url],
        folder ? [folder.id] : []
      );

      let savedToSupabase = false;
      if (args.save_to_supabase !== false && imported.ads.length > 0) {
        const supabase = getSupabaseServerClient();
        if (supabase) {
          if (imported.ads.some(isCustomMediaAd)) {
            await ensureCustomMediaBrand();
          }
          const { error } = await supabase
            .from("adtrack_ads")
            .upsert(imported.ads.map(toAdRow), { onConflict: "id" });
          if (error) {
            return errorViewResult(error.message, "import_ad_link");
          }
          savedToSupabase = true;
          invalidateMcpCache();
        }
      }

      const serialized = imported.ads.map((a) => serializeAdSummary(a, undefined, baseOrigin));

      return appViewResult(
        `Importerede ${serialized.length} kreativ(er) fra ${args.url}${imported.scrapedLive ? " (live scrape)" : " (link fallback)"}${folder ? ` i mappe "${folder.name}"` : ""}${savedToSupabase ? " og gemt i Supabase" : ""}.`,
        {
          view: "import_result",
          app_url: baseOrigin,
          url: args.url,
          scrapedLive: imported.scrapedLive,
          ads: serialized,
          saved_to_supabase: savedToSupabase,
          folder: folder ? { id: folder.id, name: folder.name } : null,
        }
      );
    }
  );

  // =========================================================================
  // DATA RESOURCES
  // =========================================================================
  server.registerResource(
    "catalog-summary",
    "flake://catalog/summary",
    {
      title: "Flake Catalog Summary",
      description: "Live overview of tracked shops, ad counts, and connectors in Flake.",
      mimeType: "application/json",
    },
    async (uri) => {
      const [brands, rawAds, folders] = await Promise.all([
        loadAllBrands(),
        loadAllAds(),
        loadFolders(),
      ]);
      const ads = dedupeAds(rawAds).filter((a) => !isCustomMediaAd(a));
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                app_url: baseOrigin,
                shops_count: brands.length,
                unique_ads_count: ads.length,
                folders_count: folders.length,
                shops: brands.slice(0, 25).map((b) => serializeBrandSummary(b, baseOrigin)),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.registerResource(
    "folders",
    "flake://folders",
    {
      title: "Flake Swipe-File Folders",
      description: "All swipe-file folders configured in Flake.",
      mimeType: "application/json",
    },
    async (uri) => {
      const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              { folders: enrichFolders(folders, allAds, baseOrigin) },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // =========================================================================
  // PROMPTS
  // =========================================================================
  server.registerPrompt(
    "creative-brief-from-competitor",
    {
      title: "Creative Brief From Competitor",
      description:
        "Builds a performance marketing creative brief (hooks, angles, offers, funnels) modeled on a competitor tracked in Flake.",
      argsSchema: {
        brand: z.string().describe("Brand name or domain tracked in Flake"),
      },
    },
    ({ brand }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use Flake MCP tools to analyze "${brand}" end-to-end:
1. Call \`get_shop_intelligence\` for "${brand}" to get their revenue/AOV estimate, offer strategy, bestsellers, audience demographics, and top ranked ads.
2. Call \`get_shop_hooks_and_funnels\` for "${brand}" to extract their top 0-3s spoken hooks and dedicated landing pages.
3. For their #1 or #2 top-ranked video ad, call \`get_ad_details\` (and \`transcribe_ad_video\` if missing a transcript), plus \`audit_landing_page\` on their main dedicated LP.
4. Synthesize a concrete Creative Strategy Brief with: (a) Winning Offer Stack, (b) Top 5 Hook Variations to test, (c) Script Structure (0-3s hook, problem, proof, CTA), and (d) Landing Page Funnel recommendations.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "winning-hooks-research",
    {
      title: "Winning Hooks Research",
      description:
        "Finds top-performing spoken hooks and scaled creative formats across Flake's DK or US catalog.",
      argsSchema: {
        market: z.enum(["ALL", "DK", "US"]).optional(),
        topic: z.string().optional().describe("Optional angle, product, or keyword"),
      },
    },
    ({ market = "ALL", topic }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Find the strongest proven ad hooks in Flake (market: ${market}${
              topic ? `, topic: "${topic}"` : ""
            }):
1. Call \`search_ads\` with \`market: "${market}"\`, \`media_type: "video"\`, \`scaled_only: true\`, \`sort_by: "top"\`${
              topic ? `, \`query: "${topic}"\`` : ""
            }, \`limit: 15\`.
2. Call \`get_shop_hooks_and_funnels\` to inspect spoken 0-3s hooks and high-converting LPs.
3. Summarize the recurring hook patterns, why they work, and give 10 ready-to-shoot hook scripts adapted to our brand.`,
          },
        },
      ],
    })
  );

  return server;
}
