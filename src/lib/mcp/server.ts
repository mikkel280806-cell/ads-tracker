import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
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
import { dedupeAds, getActiveDays, isDedicatedLandingPage } from "@/lib/url-parser";
import {
  ensureCustomMediaBrand,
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
import type { Ad, Board } from "@/lib/types";

function jsonResult(data: unknown, isError = false) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  };
}

export function createFlakeMcpServer(baseOrigin: string): McpServer {
  const server = new McpServer({
    name: "Flake",
    title: "Flake",
    version: "1.0.0",
    description: "E-commerce Shops & Meta Ad Intelligence",
    websiteUrl: baseOrigin,
    icons: [
      {
        src: `${baseOrigin}/icons/icon-192.png`,
        mimeType: "image/png",
        sizes: ["192x192"],
      },
      {
        src: `${baseOrigin}/icons/icon-512.png`,
        mimeType: "image/png",
        sizes: ["512x512"],
      },
    ],
  });

  // =========================================================================
  // 1. get_catalog_overview
  // =========================================================================
  server.registerTool(
    "get_catalog_overview",
    {
      title: "Get Catalog Overview",
      description:
        "Returns Flake workspace totals: tracked shops by market (DK/US), unique ads by format, top 10 shops by active ads, folders, and connector status.",
      inputSchema: {},
    },
    async () => {
      const [brands, rawAds, folders] = await Promise.all([
        loadAllBrands(),
        loadAllAds(),
        loadFolders(),
      ]);
      const ads = dedupeAds(rawAds).filter((a) => !isCustomMediaAd(a));
      const dkBrands = brands.filter((b) => b.market === "DK");
      const usBrands = brands.filter((b) => b.market !== "DK");
      const dkAds = ads.filter((a) => a.market === "DK");
      const usAds = ads.filter((a) => a.market !== "DK");

      const byFormat = {
        video: ads.filter((a) => a.media_type === "video").length,
        image: ads.filter((a) => a.media_type === "image").length,
        carousel: ads.filter((a) => a.media_type === "carousel").length,
        with_transcript: ads.filter((a) => Boolean(a.ai_transcript?.trim())).length,
        with_dedicated_lp: ads.filter((a) =>
          isDedicatedLandingPage(a.landing_page_path, a.landing_page_url)
        ).length,
      };

      const topShops = [...brands]
        .sort((a, b) => (b.active_ads_count || 0) - (a.active_ads_count || 0))
        .slice(0, 10)
        .map(serializeBrandSummary);

      return jsonResult({
        app_url: baseOrigin,
        connectors: getConnectorStatus(),
        totals: {
          shops_total: brands.length,
          shops_dk: dkBrands.length,
          shops_us_global: usBrands.length,
          unique_ads_total: ads.length,
          unique_ads_dk: dkAds.length,
          unique_ads_us_global: usAds.length,
          folders_total: folders.length,
          by_format: byFormat,
        },
        top_10_shops: topShops,
        folders,
      });
    }
  );

  // =========================================================================
  // 2. list_shops
  // =========================================================================
  server.registerTool(
    "list_shops",
    {
      title: "List Tracked Shops",
      description:
        "Filter and sort tracked e-commerce shops by market (DK/US/ALL), search query, pixel, Shopify app, minimum active ads, or monthly visits.",
      inputSchema: {
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        query: z.string().optional().describe("Filter by shop name, domain, or category"),
        pixel: z.string().optional().describe("Filter by tracking pixel (e.g. Meta Pixel, Triple Whale)"),
        shopify_app: z.string().optional().describe("Filter by installed Shopify app (e.g. Klaviyo, Rebuy)"),
        min_active_ads: z.number().int().min(0).optional(),
        min_monthly_visits: z.number().int().min(0).optional(),
        sort_by: z
          .enum(["active_ads", "monthly_visits", "revenue", "trustpilot", "name"])
          .optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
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
      return jsonResult({
        total_matched: brands.length,
        returned: Math.min(limit, brands.length),
        shops: brands.slice(0, limit).map(serializeBrandSummary),
      });
    }
  );

  // =========================================================================
  // 3. get_shop_intelligence
  // =========================================================================
  server.registerTool(
    "get_shop_intelligence",
    {
      title: "Get Shop Intelligence Dossier",
      description:
        "Returns the complete intelligence dossier for a brand/shop (by ID, name, or domain): traffic, Tranco rank, Trustpilot, DKK monthly revenue & AOV, pixels, Shopify apps, bestsellers, latest products, hidden sitemap funnels, audience demographics, DTC offer strategy, and top 5 ranked ads.",
      inputSchema: {
        brand: z.string().min(1).describe("Brand ID, name (e.g. 'Mellow'), or domain (e.g. 'thenap.dk')"),
      },
    },
    async ({ brand: brandQuery }) => {
      const brand = await resolveBrand(brandQuery);
      if (!brand) {
        return jsonResult(
          { error: `No tracked shop matched "${brandQuery}". Try list_shops first.` },
          true
        );
      }
      const brandAds = await loadAdsForBrand(brand.id);
      return jsonResult(serializeBrandDetail(brand, brandAds));
    }
  );

  // =========================================================================
  // 4. search_ads
  // =========================================================================
  server.registerTool(
    "search_ads",
    {
      title: "Search & Rank Ads",
      description:
        "Search and filter across all deduplicated Meta Ads in Flake by keyword, brand, market, media format, platform, target country, gender, age bucket, minimum reach, active days, scaled-only (3+ variants), transcript availability, dedicated LP, or folder.",
      inputSchema: {
        query: z.string().optional().describe("Search across copy, headline, spoken hook, transcript, LP URL, notes"),
        brand: z.string().optional().describe("Brand ID, name, or domain"),
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        media_type: z.enum(["all", "video", "image", "carousel"]).optional(),
        platform: z.string().optional().describe("e.g. Facebook, Instagram, Audience Network, Messenger"),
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
    },
    async (args) => {
      const result = await searchAndRankAds(args);
      return jsonResult({
        total_matched: result.totalMatched,
        offset: result.offset,
        limit: result.limit,
        resolved_brand: result.resolvedBrand,
        ads: result.items,
      });
    }
  );

  // =========================================================================
  // 5. get_ad_details
  // =========================================================================
  server.registerTool(
    "get_ad_details",
    {
      title: "Get Ad Details",
      description:
        "Returns full intelligence for a single ad by ad_id or Meta external_ad_id: full copy, video transcript, 0-3s spoken hook, local creative analysis, audience reach breakdown, brand rank & impressions, DKK spend estimate, carousel cards, media URLs, notes, and saved folders.",
      inputSchema: {
        ad_id: z.string().min(1).describe("Internal ad ID or Meta Ad Library external_ad_id"),
      },
    },
    async ({ ad_id }) => {
      const ad = await loadAdByIdOrExternalId(ad_id);
      if (!ad) {
        return jsonResult({ error: `Ad not found for ID "${ad_id}".` }, true);
      }

      const [brand, brandAds, folders] = await Promise.all([
        resolveBrand(ad.brand_id),
        loadAdsForBrand(ad.brand_id),
        loadFolders(),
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

      return jsonResult({
        id: ad.id,
        external_ad_id: ad.external_ad_id || null,
        brand_id: ad.brand_id,
        brand_name: ad.brand_name,
        brand_handle: ad.brand_handle,
        market: ad.market,
        source_type: ad.source_type,
        source_url: ad.source_url,
        media_type: ad.media_type,
        display_format: ad.display_format || null,
        aspect_ratio: ad.aspect_ratio,
        duration_seconds: ad.duration_seconds ?? null,
        media_url: ad.media_url,
        audio_url: ad.audio_url || null,
        thumbnail_url: ad.thumbnail_url,
        carousel_cards: ad.carousel_cards || null,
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
        audience: audience.hasData ? audience : null,
        raw_audience_breakdown: ad.audience_breakdown || null,
        tags: ad.tags || [],
        user_notes: ad.user_notes || "",
        is_favorite: Boolean(ad.is_favorite),
        folders: (ad.board_ids || []).map((id) => ({
          id,
          name: folderMap.get(id) || id,
        })),
      });
    }
  );

  // =========================================================================
  // 6. get_shop_hooks_and_funnels
  // =========================================================================
  server.registerTool(
    "get_shop_hooks_and_funnels",
    {
      title: "Get Hooks & Landing Page Funnels",
      description:
        "Extracts spoken 0-3s video hooks, top headlines, dedicated ad landing pages (with active ad counts & funnel classification), and hidden Shopify sitemap funnels for a specific shop or across a market.",
      inputSchema: {
        brand: z.string().optional().describe("Brand ID, name, or domain (omit to scan market-wide)"),
        market: z.enum(["ALL", "DK", "US"]).optional(),
        limit: z.number().int().min(1).max(60).optional(),
      },
    },
    async ({ brand: brandQuery, market, limit = 25 }) => {
      let targetBrand = null;
      let ads: Ad[];

      if (brandQuery?.trim()) {
        targetBrand = await resolveBrand(brandQuery);
        if (!targetBrand) {
          return jsonResult({ error: `Shop not found: "${brandQuery}"` }, true);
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
        let path = ad.landing_page_path || "/";
        try {
          path = new URL(cleanUrl).pathname || "/";
        } catch {
          // keep
        }
        const key = cleanUrl.toLowerCase();
        const cur = lpGroups.get(key) || {
          url: cleanUrl,
          path,
          funnel_type: classifyFunnelType(cleanUrl, path),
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

      return jsonResult({
        scope: targetBrand
          ? { brand_id: targetBrand.id, brand_name: targetBrand.name }
          : { market: market || "ALL" },
        total_ads_scanned: ads.length,
        spoken_hooks: spokenHooks,
        dedicated_landing_pages: dedicatedLandingPages,
        discovered_sitemap_funnels: targetBrand
          ? targetBrand.discovered_landing_pages || []
          : undefined,
      });
    }
  );

  // =========================================================================
  // 7. compare_shops
  // =========================================================================
  server.registerTool(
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
    },
    async ({ brands: brandQueries }) => {
      const resolved = await Promise.all(brandQueries.map((q) => resolveBrand(q)));
      const missing = brandQueries.filter((_, idx) => !resolved[idx]);
      if (missing.length > 0) {
        return jsonResult(
          { error: `Could not resolve shop(s): ${missing.join(", ")}` },
          true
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

      return jsonResult({
        shops: comparisons,
        tech_overlap: {
          shared_pixels: sharedPixels,
          shared_shopify_apps: sharedApps,
        },
      });
    }
  );

  // =========================================================================
  // 8. list_folders
  // =========================================================================
  server.registerTool(
    "list_folders",
    {
      title: "List Swipe-File Folders",
      description:
        "Lists all user swipe-file folders in Flake with saved ad counts and preview headlines.",
      inputSchema: {},
    },
    async () => {
      const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
      const enriched = folders.map((f) => {
        const saved = allAds.filter((a) => (a.board_ids || []).includes(f.id));
        return {
          ...f,
          saved_ads_count: saved.length,
          preview_ads: saved.slice(0, 3).map((a) => ({
            id: a.id,
            brand_name: a.brand_name,
            media_type: a.media_type,
            headline: a.headline,
          })),
        };
      });

      return jsonResult({
        total_folders: enriched.length,
        folders: enriched,
      });
    }
  );

  // =========================================================================
  // 9. get_folder_ads
  // =========================================================================
  server.registerTool(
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
    },
    async ({ folder_id, folder_name, limit = 50 }) => {
      const folder = await resolveFolder(folder_id, folder_name);
      if (!folder) {
        return jsonResult(
          { error: "Folder not found. Use list_folders to see available folders." },
          true
        );
      }

      const [brands, allAds] = await Promise.all([loadAllBrands(), loadAllAds()]);
      const folderAds = dedupeAds(
        allAds.filter((a) => (a.board_ids || []).includes(folder.id))
      );
      const rankIndex = buildAdRankIndex(folderAds, brands);

      return jsonResult({
        folder,
        total_ads: folderAds.length,
        ads: folderAds
          .slice(0, Math.min(100, limit))
          .map((a) => serializeAdSummary(a, rankIndex.get(a.id))),
      });
    }
  );

  // =========================================================================
  // 10. manage_folder
  // =========================================================================
  server.registerTool(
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
    },
    async (args) => {
      const supabase = getSupabaseServerClient();
      if (!supabase) {
        return jsonResult({ error: "Supabase is not configured on the server." }, true);
      }

      if (args.action === "create") {
        const name = args.name?.trim();
        if (!name) {
          return jsonResult({ error: "name is required when action='create'." }, true);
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
        if (error) return jsonResult({ error: error.message }, true);
        return jsonResult({ ok: true, action: "created", folder });
      }

      const existing = await resolveFolder(args.folder_id, args.name);
      if (!existing) {
        return jsonResult({ error: "Target folder not found." }, true);
      }

      if (args.action === "delete") {
        const { error } = await supabase
          .from("adtrack_folders")
          .delete()
          .eq("id", existing.id);
        if (error) return jsonResult({ error: error.message }, true);
        return jsonResult({ ok: true, action: "deleted", folder_id: existing.id });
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
      if (error) return jsonResult({ error: error.message }, true);
      return jsonResult({ ok: true, action: "updated", folder: updated });
    }
  );

  // =========================================================================
  // 11. save_ad_to_folder
  // =========================================================================
  server.registerTool(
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
    },
    async (args) => {
      const supabase = getSupabaseServerClient();
      if (!supabase) {
        return jsonResult({ error: "Supabase is not configured on the server." }, true);
      }

      const [ad, folder] = await Promise.all([
        loadAdByIdOrExternalId(args.ad_id),
        resolveFolder(args.folder_id, args.folder_name),
      ]);

      if (!ad) {
        return jsonResult({ error: `Ad "${args.ad_id}" not found.` }, true);
      }
      if (!folder) {
        return jsonResult(
          { error: "Folder not found. Provide valid folder_id or folder_name." },
          true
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

      if (error) return jsonResult({ error: error.message }, true);

      return jsonResult({
        ok: true,
        action: args.action,
        ad_id: updatedAd.id,
        folder: { id: folder.id, name: folder.name },
        board_ids: updatedAd.board_ids,
      });
    }
  );

  // =========================================================================
  // 12. update_ad_notes
  // =========================================================================
  server.registerTool(
    "update_ad_notes",
    {
      title: "Update Ad Notes & Tags",
      description:
        "Updates or appends creative strategist notes (user_notes) and/or tags on an ad in Supabase adtrack_ads.",
      inputSchema: {
        ad_id: z.string().min(1),
        user_notes: z.string().optional(),
        append: z.boolean().optional().describe("If true, appends user_notes to existing notes"),
        tags: z.array(z.string()).optional(),
        is_favorite: z.boolean().optional(),
      },
    },
    async (args) => {
      const supabase = getSupabaseServerClient();
      if (!supabase) {
        return jsonResult({ error: "Supabase is not configured on the server." }, true);
      }

      const ad = await loadAdByIdOrExternalId(args.ad_id);
      if (!ad) {
        return jsonResult({ error: `Ad "${args.ad_id}" not found.` }, true);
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

      if (error) return jsonResult({ error: error.message }, true);

      return jsonResult({
        ok: true,
        ad_id: updatedAd.id,
        user_notes: updatedAd.user_notes,
        tags: updatedAd.tags,
        is_favorite: updatedAd.is_favorite,
      });
    }
  );

  // =========================================================================
  // 13. audit_landing_page
  // =========================================================================
  server.registerTool(
    "audit_landing_page",
    {
      title: "Audit Live Landing Page",
      description:
        "Inspects a live landing page URL (with automatic Firecrawl bypass on Cloudflare 403/503) and returns HTTP status, response time, title, H1, price/currency, funnel classification, and conversion signals (Trustpilot, reviews, bundles, subscriptions, Klarna, etc.).",
      inputSchema: {
        url: z.string().url().describe("Full https:// landing page URL to audit"),
      },
    },
    async ({ url }) => {
      const res = await auditLandingPage(url);
      if (!res.ok) return jsonResult({ error: res.message }, true);
      return jsonResult(res.audit);
    }
  );

  // =========================================================================
  // 14. transcribe_ad_video
  // =========================================================================
  server.registerTool(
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
    },
    async (args) => {
      if (!args.ad_id && !args.video_url) {
        return jsonResult(
          { error: "Provide either ad_id or video_url." },
          true
        );
      }

      const result = await transcribeAdVideo({
        adId: args.ad_id,
        videoUrl: args.video_url,
        market: args.market,
        force: args.force,
      });

      if (!result.ok) return jsonResult(result, true);
      return jsonResult(result);
    }
  );

  // =========================================================================
  // 15. scout_brand
  // =========================================================================
  server.registerTool(
    "scout_brand",
    {
      title: "Scout New Brand / Shop",
      description:
        "Live-scouts a brand or e-commerce domain (Shopify products, pixels, apps, Tranco rank, Trustpilot, SimilarTech traffic, and up to 300 active Meta Ads via ScrapeCreators). Optionally saves the brand and ads into Supabase.",
      inputSchema: {
        query: z.string().min(1).describe("Brand name or domain URL (e.g. 'thenap.dk' or 'Cushion Lab')"),
        fetch_ads: z.boolean().optional().default(true),
        market: z.enum(["DK", "US", "EU", "GLOBAL"]).optional(),
        save_to_catalog: z
          .boolean()
          .optional()
          .default(false)
          .describe("Set true to persist the scouted brand and its ads into Supabase"),
      },
    },
    async (args) => {
      const scouted = await scoutBrand({
        query: args.query,
        fetchAds: args.fetch_ads,
        market: args.market,
      });

      if (!scouted.ok) {
        return jsonResult({ error: scouted.error }, true);
      }

      let savedToSupabase = false;
      if (args.save_to_catalog) {
        const supabase = getSupabaseServerClient();
        if (!supabase) {
          return jsonResult(
            { error: "Scout succeeded, but Supabase is not configured for saving." },
            true
          );
        }

        const { error: bErr } = await supabase
          .from("adtrack_brands")
          .upsert(toBrandRow(scouted.brand), { onConflict: "id" });
        if (bErr) return jsonResult({ error: bErr.message }, true);

        const deduped = dedupeAds(scouted.ads);
        for (let i = 0; i < deduped.length; i += 100) {
          const { error: aErr } = await supabase
            .from("adtrack_ads")
            .upsert(deduped.slice(i, i + 100).map(toAdRow), { onConflict: "id" });
          if (aErr) return jsonResult({ error: aErr.message }, true);
        }
        savedToSupabase = true;
      }

      return jsonResult({
        ok: true,
        saved_to_catalog: savedToSupabase,
        discovered: scouted.discovered,
        brand: serializeBrandSummary(scouted.brand),
        sample_ads: scouted.ads.slice(0, 5).map((a) => serializeAdSummary(a)),
      });
    }
  );

  // =========================================================================
  // RESOURCES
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
                shops: brands.slice(0, 25).map(serializeBrandSummary),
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
      const folders = await loadFolders();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ folders }, null, 2),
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
1. Call \`get_shop_intelligence\` for "${brand}" to get their revenue/AOV estimate, offer strategy, bestsellers, audience demographics, and top 5 ranked ads.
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
