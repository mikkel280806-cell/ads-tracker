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
  getCachedAllAds,
  invalidateMcpCache,
  isCustomMediaAd,
  loadAdByIdOrExternalId,
  loadAdsForBrand,
  loadAllAds,
  loadAllBrands,
  loadFolders,
  normalizeBrandKey,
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
import type {
  FlakeViewPayload,
  McpAdDetail,
  McpAdSummary,
  McpFolder,
  McpShopDetail,
  McpShopSummary,
} from "@/mcp-app/types";

const FLAKE_UI_RESOURCE_URI = "ui://flake/app.html";
const MAX_TEXT_CONTENT_CHARS = 140_000;

const FLAKE_SERVER_INSTRUCTIONS = [
  "Flake is an E-commerce Shop & Meta Ad Intelligence MCP App.",
  "",
  "CRITICAL USAGE RULES:",
  "1. ONE FOCUSED TOOL CALL PER QUESTION: Always answer with ONE targeted tool call whenever possible. Do NOT chain multiple exploratory tool calls.",
  "   - For 'top N ads from brand X' (e.g. 'top 10 ads from Bloon Paris'): call `get_winning_ads_leaderboard({ brand: 'Bloon Paris', limit: 10 })` OR `search_ads({ brand: 'Bloon Paris', sort_by: 'top', limit: 10 })` ONCE. Do NOT also call `list_shops`, `get_shop_intelligence`, or `get_shop_hooks_and_funnels` unless the user explicitly asks for shop financials, tech stack, or funnels.",
  "   - For a brand's full business/tech/offer dossier: call `get_shop_intelligence({ brand })` ONCE.",
  "   - For comparing 2-5 brands: call `compare_shops({ brands })` ONCE.",
  "   - For spoken hooks & landing page funnels: call `get_shop_hooks_and_funnels({ brand })` ONCE.",
  "   - Only call `open_flake_workspace` when the user explicitly asks to open the full Flake workspace or dashboard.",
  "2. VISUAL UI ARTIFACTS ARE ALREADY RENDERED DIRECTLY IN CHAT: Every Flake tool automatically renders a minimalist visual UI artifact directly in the user's chat — including playable video players, ad images, carousels, and shop cards. NEVER tell the user that you lack images/videos or cannot display creatives, and NEVER offer to scrape Meta Ad Library for ads already returned by Flake.",
  "3. COMPLETE DATA IN EVERY RESPONSE: Every tool returns complete structured markdown with ALL returned items (ranks, internal ad_id, Meta Ad Library ID & URL, active days, variant counts, EU reach, estimated DKK spend, headlines, 0-3s spoken hooks, copy previews, CTAs, and landing page URLs). Use this data directly without redundant follow-up queries.",
  "4. CONCISE, HIGH-SIGNAL COMMENTARY: Since the visual cards are already shown to the user, keep your commentary sharp, concise, and analytical (key takeaways, winning patterns, hooks, and recommendations).",
].join("\n");

const FLAKE_ICON_SVG_DATA_URI =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="14" fill="#0027eb"/><path d="M32 11v42M13.8 21.5l36.4 21M50.2 21.5l-36.4 21" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round"/></svg>`,
    "utf8"
  ).toString("base64");

// =========================================================================
// MARKDOWN CONTEXT FORMATTERS (for model consumption in content[0].text)
// =========================================================================

function fmtInt(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

function fmtDkk(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return `${Math.round(n).toLocaleString("en-US")} DKK`;
}

function cleanInline(text?: string | null, maxLen = 240): string {
  if (!text) return "";
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1).trimEnd()}…`;
}

function clipBlock(text?: string | null, maxLen = 4000): string {
  if (!text) return "";
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function getMetaAdLibraryUrl(ad: {
  external_ad_id?: string | null;
  source_url?: string | null;
}): string | null {
  if (ad.external_ad_id && ad.external_ad_id.trim()) {
    return `https://www.facebook.com/ads/library/?id=${encodeURIComponent(
      ad.external_ad_id.trim()
    )}`;
  }
  if (ad.source_url && ad.source_url.trim()) {
    return ad.source_url.trim();
  }
  return null;
}

function formatAdSummaryMarkdown(ad: McpAdSummary, rank: number): string {
  const mediaLabel = [
    ad.media_type.toUpperCase(),
    ad.duration_seconds ? `${ad.duration_seconds}s` : null,
    ad.carousel_cards_count && ad.carousel_cards_count > 1
      ? `${ad.carousel_cards_count} cards`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const metaUrl = getMetaAdLibraryUrl(ad);
  const idParts = [`\`ad_id: ${ad.id}\``];
  if (ad.external_ad_id) {
    idParts.push(`\`external_ad_id: ${ad.external_ad_id}\``);
  }
  if (metaUrl) {
    idParts.push(`[Meta Ad Library](${metaUrl})`);
  }

  const metricParts: string[] = [];
  if (ad.winner_score != null) {
    metricParts.push(`Score: ${ad.winner_score}${ad.tier ? ` (${ad.tier})` : ""}`);
  }
  if (ad.brand_rank != null) {
    metricParts.push(`Brand Rank: #${ad.brand_rank}`);
  }
  if (ad.eu_reach != null) {
    metricParts.push(`EU Reach: ${fmtInt(ad.eu_reach)}`);
  }
  if (ad.impressions != null && ad.impressions !== ad.eu_reach) {
    metricParts.push(`Est. Impressions: ${fmtInt(ad.impressions)}`);
  }
  if (ad.est_spend_dkk != null) {
    metricParts.push(
      `Est. Spend: ${fmtDkk(ad.est_spend_dkk)}${
        ad.est_daily_spend_dkk != null ? ` (${fmtDkk(ad.est_daily_spend_dkk)}/day)` : ""
      }`
    );
  }
  if (ad.started_running_at) {
    metricParts.push(`Started: ${ad.started_running_at.slice(0, 10)}`);
  }
  metricParts.push(`Transcript: ${ad.has_transcript ? "Yes" : "No"}`);

  const lines: string[] = [
    `### #${rank} — ${ad.brand_name} | ${mediaLabel} | ${ad.active_days}d active | ${ad.duplicated_count}x variants`,
    `- **IDs:** ${idParts.join(" | ")}`,
    `- **Metrics:** ${metricParts.join(" | ")}`,
  ];

  if (ad.headline) {
    lines.push(`- **Headline:** ${cleanInline(ad.headline, 220)}`);
  }
  if (ad.hook_0_3s) {
    lines.push(`- **Hook (0-3s):** "${cleanInline(ad.hook_0_3s, 240)}"`);
  }
  if (ad.primary_text_preview) {
    lines.push(`- **Copy Preview:** ${cleanInline(ad.primary_text_preview, 240)}`);
  }
  lines.push(
    `- **CTA:** ${ad.cta_text || "—"} | **Landing Page:** ${ad.landing_page_url || "—"}${
      ad.has_dedicated_lp ? " (Dedicated LP)" : ""
    }`
  );
  if (ad.user_notes) {
    lines.push(`- **Notes:** ${cleanInline(ad.user_notes, 180)}`);
  }
  return lines.join("\n");
}

function formatAdsListMarkdown(opts: {
  title: string;
  ads: McpAdSummary[];
  totalMatched: number;
  offset?: number;
  resolvedBrand?: { id: string; name: string } | null;
  filterSummary?: string;
}): string {
  const offset = opts.offset ?? 0;
  const uiNote = `[UI rendered: ${opts.ads.length} interactive ad/video cards are displayed directly to the user.]`;
  const rangeLabel =
    opts.ads.length > 0
      ? `showing ${offset + 1}–${offset + opts.ads.length} of ${opts.totalMatched} matched`
      : `0 of ${opts.totalMatched} matched`;
  const brandLabel = opts.resolvedBrand
    ? ` | Brand: **${opts.resolvedBrand.name}** (\`${opts.resolvedBrand.id}\`)`
    : "";
  const filterLabel = opts.filterSummary ? ` | Filters: ${opts.filterSummary}` : "";

  const header = `${uiNote}\n\n## ${opts.title} (${rangeLabel})${brandLabel}${filterLabel}`;
  if (opts.ads.length === 0) {
    return `${header}\n\nNo ads matched the requested filters.`;
  }

  const blocks = opts.ads.map((ad, idx) => formatAdSummaryMarkdown(ad, offset + idx + 1));
  return `${header}\n\n${blocks.join("\n\n")}`;
}

function formatShopSummaryMarkdown(shop: McpShopSummary, rank: number): string {
  const tp = shop.trustpilot_score
    ? `${shop.trustpilot_score}/5 (${fmtInt(shop.trustpilot_reviews)} reviews)`
    : "—";
  const pixels =
    shop.pixels && shop.pixels.length > 0 ? shop.pixels.join(", ") : "—";
  const apps =
    shop.shopify_apps && shop.shopify_apps.length > 0 ? shop.shopify_apps.join(", ") : "—";

  return [
    `${rank}. **${shop.name}** (\`id: ${shop.id}\`) — ${shop.website_url || "—"} | Market: ${shop.market}${shop.category ? ` | ${shop.category}` : ""}`,
    `   - **Metrics:** ${shop.active_ads_count} active ads | ${fmtInt(shop.monthly_visits)} monthly visits | Est. Revenue: ${shop.formatted_monthly_revenue}/mo | Est. AOV: ${shop.estimated_aov_dkk} | Trustpilot: ${tp}`,
    `   - **Tech Stack:** Pixels (${shop.pixels_count}): ${pixels} | Shopify Apps (${shop.shopify_apps_count}): ${apps} | Funnels: ${shop.discovered_funnels_count}`,
  ].join("\n");
}

function formatShopsListMarkdown(opts: {
  title: string;
  shops: McpShopSummary[];
  totalMatched: number;
  filterSummary?: string;
}): string {
  const uiNote = `[UI rendered: ${opts.shops.length} interactive shop cards are displayed directly to the user.]`;
  const filterLabel = opts.filterSummary ? ` | ${opts.filterSummary}` : "";
  const header = `${uiNote}\n\n## ${opts.title} (${opts.shops.length} shown of ${opts.totalMatched} matched${filterLabel})`;
  if (opts.shops.length === 0) {
    return `${header}\n\nNo tracked shops matched the filters.`;
  }
  return `${header}\n\n${opts.shops.map((s, i) => formatShopSummaryMarkdown(s, i + 1)).join("\n\n")}`;
}

function formatShopDetailMarkdown(detail: McpShopDetail): string {
  const uiNote = `[UI rendered: Interactive shop intelligence dossier & ${detail.top_5_ads.length} top ad/video cards for ${detail.name} are displayed directly to the user.]`;
  const sections: string[] = [
    uiNote,
    `## ${detail.name} (\`id: ${detail.id}\`) — ${detail.website_url}`,
  ];

  const metaBits = [
    `Market: ${detail.market}`,
    detail.category ? `Category: ${detail.category}` : null,
    `Shopify: ${detail.is_shopify ? `Yes${detail.shopify_theme ? ` (${detail.shopify_theme})` : ""}` : "No"}`,
    detail.meta_page_id ? `Meta Page ID: \`${detail.meta_page_id}\`` : null,
    detail.meta_ad_library_url ? `[Meta Ad Library](${detail.meta_ad_library_url})` : null,
  ].filter(Boolean);
  sections.push(metaBits.join(" | "));
  if (detail.description) {
    sections.push(`> ${cleanInline(detail.description, 320)}`);
  }

  const tpText = detail.trustpilot
    ? `${detail.trustpilot.score}/5 (${fmtInt(detail.trustpilot.reviews)} reviews)`
    : "—";
  sections.push(
    [
      "### Performance & Revenue",
      `- **Active Ads:** ${detail.active_ads_count} (DB unique: ${detail.media_mix.total_unique_ads} — ${detail.media_mix.video} video, ${detail.media_mix.image} image, ${detail.media_mix.carousel} carousel, ${detail.media_mix.transcribed_videos} transcribed)`,
      `- **Traffic:** ${fmtInt(detail.monthly_visits)} monthly visits${detail.traffic_source ? ` (${detail.traffic_source})` : ""}${detail.traffic_growth_pct != null ? ` | Growth: ${detail.traffic_growth_pct}%` : ""}${detail.tranco_rank ? ` | Tranco Rank: #${fmtInt(detail.tranco_rank)}` : ""}`,
      `- **Est. Monthly Revenue:** ${detail.revenue_estimate.formatted_revenue}/mo (${fmtDkk(detail.revenue_estimate.monthly_revenue_dkk)}) | **Est. AOV:** ${detail.revenue_estimate.formatted_aov} (CVR: ${detail.revenue_estimate.cvr_pct}%, Bundles: ${detail.revenue_estimate.has_bundles ? "Yes" : "No"}, Source: ${detail.revenue_estimate.aov_source})`,
      `- **Trustpilot:** ${tpText}`,
    ].join("\n")
  );

  sections.push(
    [
      "### Tech Stack",
      `- **Pixels (${detail.pixels.length}):** ${detail.pixels.join(", ") || "—"}`,
      `- **Shopify Apps (${detail.shopify_apps.length}):** ${detail.shopify_apps.join(", ") || "—"}`,
    ].join("\n")
  );

  const offerLines = [
    "### Offer Strategy",
    `- **Primary Stack:** ${detail.offer_strategy.primary_stack || "—"}`,
  ];
  if (detail.offer_strategy.levers.length > 0) {
    offerLines.push("- **Offer Levers:**");
    for (const lever of detail.offer_strategy.levers) {
      offerLines.push(
        `  - **${lever.label}:** ${lever.detail} (${lever.ad_count} ads / ${lever.ad_pct}%${lever.store_signal ? ", confirmed on store" : ""})`
      );
    }
  }
  if (detail.offer_strategy.tested_claims.length > 0) {
    offerLines.push("- **Tested Claims:**");
    for (const claim of detail.offer_strategy.tested_claims) {
      offerLines.push(
        `  - [${claim.tag}] "${cleanInline(claim.text, 180)}" (\`ad_id: ${claim.ad_id}\`)`
      );
    }
  }
  sections.push(offerLines.join("\n"));

  if (detail.audience_summary) {
    const a = detail.audience_summary;
    const countries = a.top_countries
      .map((c) => `${c.code} ${c.pct}% (${fmtInt(c.reach)})`)
      .join(", ");
    sections.push(
      [
        "### Audience Summary",
        `- **Headline:** ${a.headline}`,
        `- **Total EU Reach:** ${fmtInt(a.total_eu_reach)} | **Gender:** ${a.dominant_gender} (${a.female_pct}% F / ${a.male_pct}% M)${a.core_age_span ? ` | **Core Age:** ${a.core_age_span}` : ""}`,
        countries ? `- **Top Countries:** ${countries}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (detail.top_products.length > 0) {
    const prodLines = ["### Top Products"];
    detail.top_products.forEach((p, idx) => {
      const price = p.price
        ? `${p.price}${p.currency ? ` ${p.currency}` : ""}${p.compare_at_price ? ` (was ${p.compare_at_price})` : ""}`
        : "—";
      prodLines.push(
        `${idx + 1}. **${p.title}** — ${price}${p.review_count ? ` | ${p.review_count} reviews` : ""}${p.url ? ` | ${p.url}` : ""}`
      );
    });
    sections.push(prodLines.join("\n"));
  }

  if (detail.latest_products.length > 0) {
    const latestLines = ["### Latest Products"];
    detail.latest_products.forEach((p, idx) => {
      const price = p.price ? `${p.price}${p.currency ? ` ${p.currency}` : ""}` : "—";
      latestLines.push(`${idx + 1}. **${p.title}** — ${price}${p.url ? ` | ${p.url}` : ""}`);
    });
    sections.push(latestLines.join("\n"));
  }

  if (detail.discovered_landing_pages.length > 0) {
    const lpLines = [`### Discovered Funnels & Landing Pages (${detail.discovered_landing_pages.length})`];
    detail.discovered_landing_pages.forEach((lp, idx) => {
      lpLines.push(
        `${idx + 1}. [${lp.kind}] \`${lp.path}\`${lp.title ? ` — ${cleanInline(lp.title, 120)}` : ""} | ${lp.url}`
      );
    });
    sections.push(lpLines.join("\n"));
  }

  if (detail.top_5_ads.length > 0) {
    sections.push(
      `### Top Ranked Ads (${detail.top_5_ads.length})\n\n${detail.top_5_ads
        .map((ad, idx) => formatAdSummaryMarkdown(ad, idx + 1))
        .join("\n\n")}`
    );
  }

  return sections.join("\n\n");
}

function formatAdDetailMarkdown(ad: McpAdDetail): string {
  const uiNote = `[UI rendered: Interactive ad/video inspector for ${ad.brand_name} (\`${ad.id}\`) is displayed directly to the user.]`;
  const metaUrl = getMetaAdLibraryUrl(ad);
  const sections: string[] = [
    uiNote,
    `## Ad Details — ${ad.brand_name} (${ad.media_type.toUpperCase()})`,
  ];

  const metaLines = [
    `- **IDs:** \`ad_id: ${ad.id}\`${ad.external_ad_id ? ` | \`external_ad_id: ${ad.external_ad_id}\`` : ""}${metaUrl ? ` | [Meta Ad Library](${metaUrl})` : ""}`,
    `- **Brand:** ${ad.brand_name} (\`brand_id: ${ad.brand_id}\`${ad.brand_handle ? `, ${ad.brand_handle}` : ""}) | Market: ${ad.market} | Source: ${ad.source_type}`,
    `- **Status:** ${ad.is_active ? "Active" : "Inactive"} | Started: ${ad.started_running_at.slice(0, 10)} (${ad.active_days}d active) | Variants: ${ad.duplicated_count}x | Platforms: ${ad.platforms.join(", ") || "—"}`,
  ];
  if (ad.ranking) {
    metaLines.push(
      `- **Ranking:** Brand Rank #${ad.ranking.brandRank}/${ad.ranking.brandTotalAds} | Winner Score: ${ad.ranking.winnerScore} (${ad.ranking.tier}) | Impressions: ${fmtInt(ad.ranking.impressions)} (${fmtInt(ad.ranking.dailyImpressions)}/day, ${ad.ranking.impressionsSource})`
    );
  }
  if (ad.spend_dkk) {
    metaLines.push(
      `- **Est. Spend:** ${ad.spend_dkk.formattedTotal} total (${ad.spend_dkk.formattedDaily}/day)`
    );
  }
  sections.push(metaLines.join("\n"));

  const copyLines = ["### Creative Copy & Funnel"];
  if (ad.headline) copyLines.push(`- **Headline:** ${cleanInline(ad.headline, 300)}`);
  if (ad.link_description) {
    copyLines.push(`- **Link Description:** ${cleanInline(ad.link_description, 300)}`);
  }
  copyLines.push(`- **CTA:** ${ad.cta_text || "—"}`);
  copyLines.push(
    `- **Landing Page:** ${ad.landing_page_url || "—"}${ad.is_dedicated_lp ? " (Dedicated LP)" : ""}`
  );
  if (ad.hook_0_3s) copyLines.push(`- **Hook (0-3s):** "${cleanInline(ad.hook_0_3s, 320)}"`);
  if (ad.primary_text) {
    copyLines.push(`\n**Primary Text:**\n${clipBlock(ad.primary_text, 3500)}`);
  }
  if (ad.transcript) {
    copyLines.push(`\n**Full Video Transcript:**\n${clipBlock(ad.transcript, 6000)}`);
  }
  sections.push(copyLines.join("\n"));

  if (ad.creative_analysis) {
    const ca = ad.creative_analysis;
    sections.push(
      [
        "### Creative Analysis",
        `- **Scaling Tier:** ${ca.scalingTier} — ${ca.scalingReason}`,
        `- **Hook Category:** ${ca.hookCategory} | **Funnel Type:** ${ca.funnelType} | **Copy Style:** ${ca.copyStyle} (${ca.wordCount} words)`,
        `- **Offers:** ${ca.offers.join(", ") || "—"}`,
        `- **Social Proof:** ${ca.socialProof.join(", ") || "—"}`,
      ].join("\n")
    );
  }

  if (ad.audience) {
    const au = ad.audience;
    const countries = au.countries.map((c) => `${c.code} ${c.pct}%`).join(", ");
    sections.push(
      [
        "### Audience Breakdown",
        `- **Headline:** ${au.headline}`,
        `- **Total EU Reach:** ${fmtInt(au.totalReach)} | **Gender:** ${au.femalePct}% F / ${au.malePct}% M${au.coreAgeSpan ? ` | **Core Age:** ${au.coreAgeSpan}` : ""}`,
        countries ? `- **Countries:** ${countries}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  const mediaLines = [
    "### Media & Assets",
    `- **Format:** ${ad.media_type}${ad.display_format ? ` (${ad.display_format})` : ""}${ad.aspect_ratio ? ` | Aspect: ${ad.aspect_ratio}` : ""}${ad.duration_seconds ? ` | Duration: ${ad.duration_seconds}s` : ""}`,
    `- **Media URL:** ${ad.media_url || "—"}`,
    `- **Thumbnail URL:** ${ad.thumbnail_url || "—"}`,
  ];
  if (ad.audio_url) mediaLines.push(`- **Audio URL:** ${ad.audio_url}`);
  if (ad.carousel_cards && ad.carousel_cards.length > 0) {
    mediaLines.push(`- **Carousel Cards (${ad.carousel_cards.length}):**`);
    ad.carousel_cards.forEach((card, idx) => {
      mediaLines.push(
        `  ${idx + 1}. [${card.media_type}] ${card.headline ? `"${cleanInline(card.headline, 140)}"` : "Card"}${card.body ? ` — ${cleanInline(card.body, 160)}` : ""}${card.cta_text ? ` | CTA: ${card.cta_text}` : ""}${card.landing_page_url ? ` | LP: ${card.landing_page_url}` : ""}`
      );
    });
  }
  sections.push(mediaLines.join("\n"));

  const orgLines = [
    "### Swipe-File Metadata",
    `- **Favorite:** ${ad.is_favorite ? "Yes" : "No"} | **Tags:** ${ad.tags.join(", ") || "—"}`,
    `- **Folders:** ${ad.folders.map((f) => `${f.name} (\`${f.id}\`)`).join(", ") || "—"}`,
  ];
  if (ad.user_notes) {
    orgLines.push(`- **Strategist Notes:** ${clipBlock(ad.user_notes, 1500)}`);
  }
  sections.push(orgLines.join("\n"));

  return sections.join("\n\n");
}

function formatFoldersMarkdown(folders: McpFolder[], title = "Swipe-File Folders"): string {
  const uiNote = `[UI rendered: Interactive swipe-file folders view (${folders.length} folders) is displayed directly to the user.]`;
  const header = `${uiNote}\n\n## ${title} (${folders.length})`;
  if (folders.length === 0) {
    return `${header}\n\nNo swipe-file folders created yet.`;
  }
  const lines = folders.map((f, idx) => {
    const previews =
      f.preview_ads && f.preview_ads.length > 0
        ? `\n   - **Sample Saved Ads:** ${f.preview_ads
            .map(
              (p) =>
                `${p.brand_name} [${p.media_type}] "${cleanInline(p.headline, 80) || p.id}" (\`${p.id}\`)`
            )
            .join(" | ")}`
        : "";
    return `${idx + 1}. **${f.name}** (\`id: ${f.id}\`) — ${f.saved_ads_count ?? 0} saved ads | Color: \`${f.accent_color}\`${f.description ? ` | ${cleanInline(f.description, 160)}` : ""}${previews}`;
  });
  return `${header}\n\n${lines.join("\n\n")}`;
}

function formatOverviewMarkdown(
  overview: {
    connectors: Record<string, unknown>;
    totals: {
      shops_total: number;
      shops_dk: number;
      shops_us_global: number;
      unique_ads_total: number;
      unique_ads_dk: number;
      unique_ads_us_global: number;
      folders_total: number;
      by_format: {
        video: number;
        image: number;
        carousel: number;
        with_transcript: number;
        with_dedicated_lp: number;
      };
    };
    top_10_shops: McpShopSummary[];
    folders: McpFolder[];
    top_ads: McpAdSummary[];
  },
  isWorkspace: boolean
): string {
  const label = isWorkspace ? "Flake Workspace Overview" : "Flake Catalog Overview";
  const uiNote = `[UI rendered: Interactive ${label} with top shops & ${overview.top_ads.length} top ad/video cards is displayed directly to the user.]`;
  const t = overview.totals;
  const sections: string[] = [
    uiNote,
    `## ${label}`,
    [
      "### Catalog Totals",
      `- **Tracked Shops:** ${t.shops_total} (${t.shops_dk} DK, ${t.shops_us_global} US/Global)`,
      `- **Unique Ads:** ${fmtInt(t.unique_ads_total)} (${fmtInt(t.unique_ads_dk)} DK, ${fmtInt(t.unique_ads_us_global)} US/Global)`,
      `- **By Format:** ${fmtInt(t.by_format.video)} video | ${fmtInt(t.by_format.image)} image | ${fmtInt(t.by_format.carousel)} carousel | ${fmtInt(t.by_format.with_transcript)} with transcript | ${fmtInt(t.by_format.with_dedicated_lp)} with dedicated LP`,
      `- **Swipe-File Folders:** ${t.folders_total}`,
    ].join("\n"),
  ];

  if (overview.top_10_shops.length > 0) {
    sections.push(
      `### Top ${overview.top_10_shops.length} Shops by Active Ads\n\n${overview.top_10_shops
        .map((s, idx) => formatShopSummaryMarkdown(s, idx + 1))
        .join("\n\n")}`
    );
  }

  if (overview.top_ads.length > 0) {
    sections.push(
      `### Top ${overview.top_ads.length} Winning Ads\n\n${overview.top_ads
        .map((ad, idx) => formatAdSummaryMarkdown(ad, idx + 1))
        .join("\n\n")}`
    );
  }

  if (overview.folders.length > 0) {
    sections.push(
      `### Folders (${overview.folders.length})\n${overview.folders
        .map((f) => `- **${f.name}** (\`id: ${f.id}\`): ${f.saved_ads_count ?? 0} saved ads`)
        .join("\n")}`
    );
  }

  return sections.join("\n\n");
}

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
  const safeText =
    summaryText.length > MAX_TEXT_CONTENT_CHARS
      ? `${summaryText.slice(0, MAX_TEXT_CONTENT_CHARS - 80)}\n\n…[output clipped to stay within MCP response size budget]`
      : summaryText;

  return {
    content: [
      {
        type: "text" as const,
        text: safeText,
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

  const server = new McpServer(
    {
      name: "Flake",
      title: "Flake",
      version: "2.0.0",
      description:
        "E-commerce Shops & Meta Ad Intelligence with minimalist interactive MCP Apps artifacts",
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
    },
    {
      instructions: FLAKE_SERVER_INSTRUCTIONS,
    }
  );

  const uiResourceMeta = {
    csp: {
      resourceDomains: getMcpResourceCspDomains(baseOrigin),
    },
    prefersBorder: false,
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
  // 1. open_flake_workspace
  // =========================================================================
  registerAppTool(
    server,
    "open_flake_workspace",
    {
      title: "Open Flake Workspace",
      description:
        "ONLY call when the user explicitly asks to open the Flake workspace or dashboard. For specific questions about ads, shops, hooks, or folders, call the dedicated tool directly instead (e.g. search_ads, get_winning_ads_leaderboard, get_shop_intelligence, or list_shops).",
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
          formatShopsListMarkdown({
            title: "Flake Workspace — Tracked Shops",
            shops,
            totalMatched: brands.length,
            filterSummary: `market=${args.market || "ALL"}, sort=active_ads`,
          }),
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
        const [result, folders] = await Promise.all([
          searchAndRankAds({
            market: args.market || "ALL",
            sort_by: "top",
            limit: 15,
            baseOrigin,
          }),
          loadFolders(),
        ]);
        const cachedAds = getCachedAllAds() || [];
        return appViewResult(
          formatAdsListMarkdown({
            title: "Flake Workspace — Top Ads",
            ads: result.items,
            totalMatched: result.totalMatched,
            offset: result.offset,
            resolvedBrand: result.resolvedBrand,
            filterSummary: `market=${args.market || "ALL"}, sort=top`,
          }),
          {
            view: "ads",
            app_url: baseOrigin,
            total_matched: result.totalMatched,
            offset: result.offset,
            limit: result.limit,
            resolved_brand: result.resolvedBrand,
            filters: { market: args.market || "ALL", sort_by: "top" },
            ads: result.items,
            folders: enrichFolders(folders, cachedAds, baseOrigin),
          }
        );
      }

      if (tab === "folders") {
        const [folders, allAds] = await Promise.all([loadFolders(), loadAllAds()]);
        const enriched = enrichFolders(folders, allAds, baseOrigin);
        return appViewResult(
          formatFoldersMarkdown(enriched, "Flake Workspace — Swipe-File Folders"),
          {
            view: "folders",
            app_url: baseOrigin,
            total_folders: enriched.length,
            folders: enriched,
          }
        );
      }

      const overview = await buildOverviewData(args.market);
      return appViewResult(formatOverviewMarkdown(overview, true), {
        view: "workspace",
        app_url: baseOrigin,
        initial_tab: tab,
        ...overview,
      });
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
        "Returns Flake workspace-wide summary totals (tracked shops by market, unique ads by format, top 10 shops, top winning ads, and folders). Use only when the user asks for an overall catalog overview — not for brand-specific queries.",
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
      return appViewResult(formatOverviewMarkdown(overview, false), {
        view: "overview",
        app_url: baseOrigin,
        ...overview,
      });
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
        "Browse, filter, and sort tracked e-commerce shops by market (DK/US/ALL), keyword, pixel, Shopify app, minimum active ads, or monthly visits. Renders interactive shop cards in chat. Do NOT call this just to look up a brand before calling search_ads or get_winning_ads_leaderboard — those tools resolve brand names and domains automatically.",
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
        const qKey = normalizeBrandKey(args.query);
        brands = brands.filter(
          (b) =>
            b.name.toLowerCase().includes(q) ||
            b.website_url.toLowerCase().includes(q) ||
            b.category.toLowerCase().includes(q) ||
            (qKey.length >= 2 &&
              (normalizeBrandKey(b.name).includes(qKey) ||
                normalizeBrandKey(b.website_url).includes(qKey) ||
                normalizeBrandKey(b.id).includes(qKey)))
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

      const activeFilters = [
        args.market && args.market !== "ALL" ? `market=${args.market}` : null,
        args.query ? `query="${args.query}"` : null,
        args.pixel ? `pixel="${args.pixel}"` : null,
        args.shopify_app ? `app="${args.shopify_app}"` : null,
        `sort=${sortBy}`,
      ]
        .filter(Boolean)
        .join(", ");

      return appViewResult(
        formatShopsListMarkdown({
          title: "Tracked Shops",
          shops,
          totalMatched: brands.length,
          filterSummary: activeFilters,
        }),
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
        "Returns the complete intelligence dossier for one brand/shop (by name, domain, or ID): traffic, Tranco rank, Trustpilot, DKK monthly revenue & AOV, pixels, Shopify apps, bestsellers, latest products, hidden sitemap funnels, audience demographics, DTC offer strategy, and top ranked ads. Use when the user asks for a shop's business metrics, revenue, tech stack, or full brand dossier.",
      inputSchema: {
        brand: z
          .string()
          .min(1)
          .describe("Brand ID, name (e.g. 'Bloon Paris', 'Mellow'), or domain (e.g. 'thenap.dk')"),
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

      const [brandAds, folders] = await Promise.all([
        loadAdsForBrand(brand.id),
        loadFolders(),
      ]);
      const detail = serializeBrandDetail(brand, brandAds, baseOrigin);

      return appViewResult(formatShopDetailMarkdown(detail), {
        view: "shop_detail",
        app_url: baseOrigin,
        shop: detail,
        folders: enrichFolders(folders, getCachedAllAds() || brandAds, baseOrigin),
      });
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
        "Primary single-call tool to search, filter, and rank deduplicated Meta Ads across Flake by brand name/domain, keyword, market, media format (video/image/carousel), platform, country, gender, age, min_reach, min_active_days, scaled_only (3+ variants), transcript availability, dedicated LP, folder, sort_by (top/reach/longest/duplicated/newest), and limit (up to 50). Automatically resolves brand names/domains and renders playable video/image cards directly in chat.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Search across copy, headline, spoken hook, transcript, LP URL, notes"),
        brand: z.string().optional().describe("Brand ID, name (e.g. 'Bloon Paris'), or domain"),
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
      const [result, folders] = await Promise.all([
        searchAndRankAds({ ...args, baseOrigin }),
        loadFolders(),
      ]);
      const cachedAds = getCachedAllAds() || [];

      const activeFilters = [
        args.query ? `query="${args.query}"` : null,
        args.market && args.market !== "ALL" ? `market=${args.market}` : null,
        args.media_type && args.media_type !== "all" ? `media=${args.media_type}` : null,
        args.scaled_only ? "scaled_only=true" : null,
        args.dedicated_lp_only ? "dedicated_lp=true" : null,
        args.has_transcript ? "has_transcript=true" : null,
        args.min_active_days ? `min_days=${args.min_active_days}` : null,
        args.min_reach ? `min_reach=${args.min_reach}` : null,
        `sort=${args.sort_by || "top"}`,
      ]
        .filter(Boolean)
        .join(", ");

      return appViewResult(
        formatAdsListMarkdown({
          title: result.resolvedBrand
            ? `Ads — ${result.resolvedBrand.name}`
            : args.brand
              ? `Ads — ${args.brand}`
              : "Ads Search Results",
          ads: result.items,
          totalMatched: result.totalMatched,
          offset: result.offset,
          resolvedBrand: result.resolvedBrand,
          filterSummary: activeFilters,
        }),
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
          folders: enrichFolders(folders, cachedAds, baseOrigin),
        }
      );
    }
  );

  // =========================================================================
  // 6. get_winning_ads_leaderboard
  // =========================================================================
  registerAppTool(
    server,
    "get_winning_ads_leaderboard",
    {
      title: "Winning Ads Leaderboard",
      description:
        "Single-call leaderboard of the highest-ranked winning Meta Ads scored by scaling variants, active runtime, EU reach, and estimated DKK spend — either for a specific brand (via the optional `brand` parameter) or across a market (ALL/DK/US). Best tool for 'top N best ads from Brand X' or 'top winning ads in DK'. Automatically renders playable video/image cards directly in chat.",
      inputSchema: {
        brand: z
          .string()
          .optional()
          .describe(
            "Optional brand ID, name (e.g. 'Bloon Paris'), or domain (e.g. 'bloon-paris.com') to rank that brand's top ads in one call"
          ),
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        media_type: z.enum(["all", "video", "image", "carousel"]).optional(),
        min_active_days: z.number().int().min(0).optional(),
        scaled_only: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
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
      const limit = Math.min(50, Math.max(1, args.limit || 15));
      const [result, folders] = await Promise.all([
        searchAndRankAds({
          brand: args.brand,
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
      ]);
      const cachedAds = getCachedAllAds() || [];

      const activeFilters = [
        args.market && args.market !== "ALL" ? `market=${args.market}` : null,
        args.media_type && args.media_type !== "all" ? `media=${args.media_type}` : null,
        args.scaled_only ? "scaled_only=true" : null,
        args.min_active_days ? `min_days=${args.min_active_days}` : null,
        "sort=top",
      ]
        .filter(Boolean)
        .join(", ");

      return appViewResult(
        formatAdsListMarkdown({
          title: result.resolvedBrand
            ? `Top ${result.items.length} Winning Ads — ${result.resolvedBrand.name}`
            : args.brand
              ? `Top ${result.items.length} Winning Ads — ${args.brand}`
              : `Top ${result.items.length} Winning Ads (${args.market || "ALL"})`,
          ads: result.items,
          totalMatched: result.totalMatched,
          offset: 0,
          resolvedBrand: result.resolvedBrand,
          filterSummary: activeFilters,
        }),
        {
          view: "leaderboard",
          app_url: baseOrigin,
          total_matched: result.totalMatched,
          offset: 0,
          limit,
          resolved_brand: result.resolvedBrand,
          filters: {
            brand: args.brand,
            market: args.market || "ALL",
            media_type: args.media_type || "all",
            scaled_only: args.scaled_only,
            sort_by: "top",
          },
          ads: result.items,
          folders: enrichFolders(folders, cachedAds, baseOrigin),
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
        "Returns full deep-dive intelligence for a single ad by internal ad_id or Meta external_ad_id: full copy, video transcript, 0-3s spoken hook, local creative analysis, audience reach breakdown, brand rank & impressions, DKK spend estimate, carousel cards, media URLs, notes, tags, and saved folders. Renders an interactive ad/video inspector in chat.",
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
        all_folders: enrichFolders(folders, getCachedAllAds() || brandAds, baseOrigin),
      };

      return appViewResult(formatAdDetailMarkdown(adDetail), {
        view: "ad_detail",
        app_url: baseOrigin,
        ad: adDetail,
      });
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
        "Extracts proven 0-3s spoken video hooks, dedicated ad landing pages (with active ad counts, variant counts & funnel classification), and hidden Shopify sitemap funnels for a specific brand or across a market. Use only when the user specifically asks for spoken hooks, landing pages, or funnels.",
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

      const scopeLabel = targetBrand
        ? `${targetBrand.name} (\`${targetBrand.id}\`)`
        : `Market: ${market || "ALL"}`;
      const mdSections: string[] = [
        `[UI rendered: Interactive hooks & landing page funnels view (${spokenHooks.length} hooks, ${dedicatedLandingPages.length} dedicated LPs) is displayed directly to the user.]`,
        `## Hooks & Funnels — ${scopeLabel} (${ads.length} ads scanned)`,
      ];

      if (spokenHooks.length > 0) {
        mdSections.push(
          `### 0–3s Spoken Hooks (${spokenHooks.length})\n` +
            spokenHooks
              .map(
                (h, idx) =>
                  `${idx + 1}. **${h.brand_name}** (${h.media_type}, ${h.active_days}d, ${h.duplicated_count}x${h.brand_rank ? `, Brand #${h.brand_rank}` : ""}) \`ad_id: ${h.ad_id}\`\n   - "${cleanInline(h.hook, 260)}"`
              )
              .join("\n")
        );
      } else {
        mdSections.push("### 0–3s Spoken Hooks (0)\nNo extracted or transcribed hooks found.");
      }

      if (dedicatedLandingPages.length > 0) {
        mdSections.push(
          `### Dedicated Ad Landing Pages (${dedicatedLandingPages.length})\n` +
            dedicatedLandingPages
              .map(
                (lp, idx) =>
                  `${idx + 1}. **[${lp.funnel_type}]** ${lp.url} (\`${lp.path}\`) — ${lp.ads_count} ads / ${lp.total_variants} variants | Brands: ${lp.brands.join(", ")} | Sample ad_ids: ${lp.sample_ad_ids.map((id) => `\`${id}\``).join(", ")}`
              )
              .join("\n")
        );
      } else {
        mdSections.push("### Dedicated Ad Landing Pages (0)\nNo dedicated ad landing pages found.");
      }

      if (sitemapFunnels && sitemapFunnels.length > 0) {
        mdSections.push(
          `### Discovered Sitemap Funnels (${sitemapFunnels.length})\n` +
            sitemapFunnels
              .map(
                (sf, idx) =>
                  `${idx + 1}. [${sf.kind}] \`${sf.path}\`${sf.title ? ` — ${cleanInline(sf.title, 120)}` : ""} | ${sf.url}`
              )
              .join("\n")
        );
      }

      return appViewResult(mdSections.join("\n\n"), {
        view: "hooks_funnels",
        app_url: baseOrigin,
        scope: targetBrand
          ? { brand_id: targetBrand.id, brand_name: targetBrand.name }
          : { market: market || "ALL" },
        total_ads_scanned: ads.length,
        spoken_hooks: spokenHooks,
        dedicated_landing_pages: dedicatedLandingPages,
        discovered_sitemap_funnels: sitemapFunnels,
      });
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
        "Single-call side-by-side benchmark of 2 to 5 tracked shops across active ads, traffic, DKK monthly revenue & AOV, Trustpilot, media mix, offer strategy, core audience, and shared vs unique tech stack.",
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

      const tableRows = [
        "| Shop | Market | Active Ads (DB Unique) | Monthly Visits | Est. Revenue/mo | Est. AOV | Trustpilot | Media Mix (V/I/C) | Offer Stack |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ...comparisons.map((c) => {
          const tp = c.trustpilot_score
            ? `${c.trustpilot_score}/5 (${fmtInt(c.trustpilot_reviews)})`
            : "—";
          return `| **${c.name}** (\`${c.id}\`) | ${c.market} | ${c.active_ads_count} (${c.unique_ads_in_db}) | ${fmtInt(c.monthly_visits)} | ${c.formatted_revenue} | ${c.formatted_aov} | ${tp} | ${c.media_mix.video}/${c.media_mix.image}/${c.media_mix.carousel} | ${cleanInline(c.offer_stack, 80) || "—"} |`;
        }),
      ].join("\n");

      const detailLines = comparisons.map((c) =>
        [
          `### ${c.name} (${c.website_url})`,
          `- **Audience:** ${c.audience_headline || "—"}`,
          `- **Pixels (${c.pixels.length}):** ${c.pixels.join(", ") || "—"}`,
          `- **Shopify Apps (${c.shopify_apps.length}):** ${c.shopify_apps.join(", ") || "—"}`,
        ].join("\n")
      );

      const compareMd = [
        `[UI rendered: Interactive side-by-side comparison of ${comparisons.length} shops is displayed directly to the user.]`,
        `## Shop Comparison (${comparisons.map((c) => c.name).join(" vs ")})`,
        tableRows,
        [
          "### Tech Stack Overlap",
          `- **Shared Pixels:** ${sharedPixels.join(", ") || "None"}`,
          `- **Shared Shopify Apps:** ${sharedApps.join(", ") || "None"}`,
        ].join("\n"),
        detailLines.join("\n\n"),
      ].join("\n\n");

      return appViewResult(compareMd, {
        view: "compare",
        app_url: baseOrigin,
        shops: comparisons,
        tech_overlap: {
          shared_pixels: sharedPixels,
          shared_shopify_apps: sharedApps,
        },
      });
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
        "Lists all user swipe-file folders in Flake with saved ad counts and preview items.",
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

      return appViewResult(formatFoldersMarkdown(enriched), {
        view: "folders",
        app_url: baseOrigin,
        total_folders: enriched.length,
        folders: enriched,
      });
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
        "Lists all ads, uploaded videos, and Instagram Reels saved in a specific swipe-file folder (by folder_id or folder_name). Renders playable video/image ad cards directly in chat.",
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
        formatAdsListMarkdown({
          title: `Folder "${folder.name}" (\`${folder.id}\`)`,
          ads: serialized,
          totalMatched: folderAds.length,
          offset: 0,
          filterSummary: folder.description ? cleanInline(folder.description, 100) : undefined,
        }),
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
        "Creates, updates (name, description, accent_color), or deletes a swipe-file folder in Flake.",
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
        const enriched = enrichFolders(folders, allAds, baseOrigin);
        const md = [
          `[UI rendered: Folder creation confirmation is displayed directly to the user.]`,
          `## Folder Created: ${folder.name}`,
          `- **ID:** \`${folder.id}\` | **Accent:** \`${folder.accent_color}\` | **Description:** ${folder.description}`,
          `### All Folders (${enriched.length})\n${enriched
            .map((f) => `- **${f.name}** (\`${f.id}\`): ${f.saved_ads_count ?? 0} saved ads`)
            .join("\n")}`,
        ].join("\n\n");

        return appViewResult(md, {
          view: "folder_action",
          app_url: baseOrigin,
          ok: true,
          action: "created",
          folder,
          folders: enriched,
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
        const enriched = enrichFolders(folders, allAds, baseOrigin);
        const md = [
          `[UI rendered: Folder deletion confirmation is displayed directly to the user.]`,
          `## Folder Deleted: ${existing.name} (\`${existing.id}\`)`,
          `### Remaining Folders (${enriched.length})\n${
            enriched.length > 0
              ? enriched
                  .map((f) => `- **${f.name}** (\`${f.id}\`): ${f.saved_ads_count ?? 0} saved ads`)
                  .join("\n")
              : "No folders remaining."
          }`,
        ].join("\n\n");

        return appViewResult(md, {
          view: "folder_action",
          app_url: baseOrigin,
          ok: true,
          action: "deleted",
          folder_id: existing.id,
          folders: enriched,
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
      const enriched = enrichFolders(folders, allAds, baseOrigin);
      const md = [
        `[UI rendered: Folder update confirmation is displayed directly to the user.]`,
        `## Folder Updated: ${updated.name}`,
        `- **ID:** \`${updated.id}\` | **Accent:** \`${updated.accent_color}\` | **Description:** ${updated.description}`,
        `### All Folders (${enriched.length})\n${enriched
          .map((f) => `- **${f.name}** (\`${f.id}\`): ${f.saved_ads_count ?? 0} saved ads`)
          .join("\n")}`,
      ].join("\n\n");

      return appViewResult(md, {
        view: "folder_action",
        app_url: baseOrigin,
        ok: true,
        action: "updated",
        folder: updated,
        folders: enriched,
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
        "Adds or removes an ad from a swipe-file folder (by folder_id or folder_name), optionally setting strategist notes or favorite state.",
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
      const enriched = enrichFolders(folders, allAds, baseOrigin);
      const serializedAd = serializeAdSummary(updatedAd, undefined, baseOrigin);
      const verb = args.action === "add" ? "Saved to" : "Removed from";

      const md = [
        `[UI rendered: Folder ${args.action === "add" ? "save" : "removal"} confirmation card is displayed directly to the user.]`,
        `## Ad ${verb} Folder "${folder.name}"`,
        `- **Ad:** ${updatedAd.brand_name} (\`ad_id: ${updatedAd.id}\`)${updatedAd.headline ? ` — "${cleanInline(updatedAd.headline, 140)}"` : ""}`,
        `- **Target Folder:** ${folder.name} (\`${folder.id}\`)`,
        `- **Current Folders for Ad:** ${updatedAd.board_ids.map((id) => `\`${id}\``).join(", ") || "None"}`,
        `- **Favorite:** ${updatedAd.is_favorite ? "Yes" : "No"}${updatedAd.user_notes ? ` | **Notes:** ${cleanInline(updatedAd.user_notes, 200)}` : ""}`,
      ].join("\n\n");

      return appViewResult(md, {
        view: "save_ad_action",
        app_url: baseOrigin,
        ok: true,
        action: args.action,
        ad_id: updatedAd.id,
        ad: serializedAd,
        folder: { id: folder.id, name: folder.name },
        board_ids: updatedAd.board_ids,
        folders: enriched,
      });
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
        "Updates or appends creative strategist notes (user_notes), tags, and/or favorite state on an ad in Flake.",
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
      const serializedAd = serializeAdSummary(updatedAd, undefined, baseOrigin);

      const md = [
        `[UI rendered: Updated ad notes & tags confirmation is displayed directly to the user.]`,
        `## Updated Notes & Tags — ${updatedAd.brand_name} (\`ad_id: ${updatedAd.id}\`)`,
        `- **Favorite:** ${updatedAd.is_favorite ? "Yes" : "No"}`,
        `- **Tags:** ${(updatedAd.tags || []).join(", ") || "—"}`,
        `- **Notes:** ${updatedAd.user_notes ? clipBlock(updatedAd.user_notes, 2000) : "—"}`,
      ].join("\n\n");

      return appViewResult(md, {
        view: "notes_action",
        app_url: baseOrigin,
        ok: true,
        ad_id: updatedAd.id,
        ad: serializedAd,
        user_notes: updatedAd.user_notes || "",
        tags: updatedAd.tags || [],
        is_favorite: Boolean(updatedAd.is_favorite),
      });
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
        "Audits a live landing page URL (with automatic Cloudflare bypass) and returns HTTP status, response time, title, H1, meta description, price/currency, funnel classification, and conversion signals (Trustpilot, reviews, bundles, subscriptions, Klarna, etc.).",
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

      const a = res.audit;
      const md = [
        `[UI rendered: Interactive landing page audit card for ${a.finalUrl} is displayed directly to the user.]`,
        `## Landing Page Audit — ${a.title || a.finalUrl}`,
        [
          `- **Requested URL:** ${a.url}`,
          `- **Final URL:** ${a.finalUrl}`,
          `- **HTTP Status:** ${a.httpStatus} | **Response Time:** ${a.responseMs} ms | **Funnel Type:** ${a.funnelType}`,
          a.title ? `- **Title:** ${cleanInline(a.title, 200)}` : null,
          a.h1 ? `- **H1:** ${cleanInline(a.h1, 200)}` : null,
          a.description ? `- **Meta Description:** ${cleanInline(a.description, 320)}` : null,
          a.price ? `- **Detected Price:** ${a.price}${a.currency ? ` ${a.currency}` : ""}` : null,
          `- **Conversion Signals (${a.conversionSignals.length}):** ${a.conversionSignals.join(", ") || "None detected"}`,
        ]
          .filter(Boolean)
          .join("\n"),
      ].join("\n\n");

      return appViewResult(md, {
        view: "lp_audit",
        app_url: baseOrigin,
        audit: res.audit,
      });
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
        "Transcribes a video ad by ad_id (or direct video_url) using Whisper/Deepgram, extracts the 0-3s spoken hook, and caches both in Flake.",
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
      const serializedLinkedAd = linkedAd
        ? serializeAdSummary(linkedAd, undefined, baseOrigin)
        : undefined;

      const md = [
        `[UI rendered: Interactive video transcription card is displayed directly to the user.]`,
        `## Video Transcript${linkedAd ? ` — ${linkedAd.brand_name} (\`ad_id: ${linkedAd.id}\`)` : args.ad_id ? ` (\`ad_id: ${args.ad_id}\`)` : ""}`,
        [
          `- **Provider:** ${result.provider}${result.cached ? " (cached)" : ""}${result.durationSec ? ` | **Duration:** ${result.durationSec}s` : ""}`,
          `- **0–3s Spoken Hook:** "${cleanInline(result.hook, 320)}"`,
        ].join("\n"),
        `### Full Transcript\n${clipBlock(result.transcript, 8000)}`,
      ].join("\n\n");

      return appViewResult(md, {
        view: "transcript",
        app_url: baseOrigin,
        ad_id: args.ad_id,
        ad: serializedLinkedAd,
        provider: result.provider,
        cached: result.cached,
        transcript: result.transcript,
        hook: result.hook,
        durationSec: result.durationSec,
      });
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
        "Live-scouts a NEW brand or e-commerce domain not yet tracked in Flake (discovers Shopify products, pixels, apps, Tranco rank, Trustpilot, traffic, and up to 300 active Meta Ads). Optionally persists the brand and ads into Supabase.",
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

      const d = scouted.discovered;
      const scoutMd = [
        `[UI rendered: Interactive brand scout report & ${sampleAds.length} sample ad/video cards for ${serializedBrand.name} are displayed directly to the user.]`,
        `## Brand Scout Report — ${serializedBrand.name} (\`id: ${serializedBrand.id}\`)`,
        [
          `- **Query:** "${args.query}" | **Website:** ${serializedBrand.website_url} | **Market:** ${serializedBrand.market} | **Saved to Catalog:** ${savedToSupabase ? "Yes" : "No"}`,
          `- **Discovery:** Shopify: ${d.isShopify ? "Yes" : "No"} | Products: ${d.productsFound} | Pixels: ${d.pixelsFound} | Shopify Apps: ${d.shopifyAppsFound} | Meta Page ID: ${d.metaPageId || "—"} | Active Ads: ${d.activeAdsCount} (${d.adsImported} imported) | Tranco Rank: ${d.trancoRank ? `#${fmtInt(d.trancoRank)}` : "—"}`,
          `- **Estimates:** Monthly Visits: ${fmtInt(serializedBrand.monthly_visits)} | Est. Revenue: ${serializedBrand.formatted_monthly_revenue}/mo | Est. AOV: ${serializedBrand.estimated_aov_dkk} | Trustpilot: ${serializedBrand.trustpilot_score ? `${serializedBrand.trustpilot_score}/5 (${fmtInt(serializedBrand.trustpilot_reviews)} reviews)` : "—"}`,
          `- **Top Pixels:** ${serializedBrand.pixels.join(", ") || "—"}`,
          `- **Top Shopify Apps:** ${serializedBrand.shopify_apps.join(", ") || "—"}`,
        ].join("\n"),
        sampleAds.length > 0
          ? `### Sample Imported Ads (${sampleAds.length})\n\n${sampleAds
              .map((ad, idx) => formatAdSummaryMarkdown(ad, idx + 1))
              .join("\n\n")}`
          : "### Sample Imported Ads (0)\nNo active ads were fetched.",
      ].join("\n\n");

      return appViewResult(scoutMd, {
        view: "scout_result",
        app_url: baseOrigin,
        query: args.query,
        saved_to_catalog: savedToSupabase,
        discovered: scouted.discovered,
        brand: serializedBrand,
        sample_ads: sampleAds,
      });
    }
  );

  // =========================================================================
  // 18. import_ad_link
  // =========================================================================
  registerAppTool(
    server,
    "import_ad_link",
    {
      title: "Import Ad or Reel URL",
      description:
        "Imports an Instagram Reel, TikTok video, or Meta Ad Library link into Flake, optionally saving it into a swipe-file folder and persisting to Supabase.",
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

      const importMd = [
        `[UI rendered: ${serialized.length} imported creative card(s) are displayed directly to the user.]`,
        `## Imported Creative Link (${serialized.length} item${serialized.length === 1 ? "" : "s"})`,
        `- **Source URL:** ${args.url} | **Mode:** ${imported.scrapedLive ? "Live scrape" : "Link fallback"} | **Saved to Supabase:** ${savedToSupabase ? "Yes" : "No"}${folder ? ` | **Folder:** ${folder.name} (\`${folder.id}\`)` : ""}`,
        serialized.length > 0
          ? serialized.map((ad, idx) => formatAdSummaryMarkdown(ad, idx + 1)).join("\n\n")
          : "No creatives could be extracted from the URL.",
      ].join("\n\n");

      return appViewResult(importMd, {
        view: "import_result",
        app_url: baseOrigin,
        url: args.url,
        scrapedLive: imported.scrapedLive,
        ads: serialized,
        saved_to_supabase: savedToSupabase,
        folder: folder ? { id: folder.id, name: folder.name } : null,
      });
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
