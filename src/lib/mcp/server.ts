import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { getConnectorStatus, getSupabaseServerClient } from "@/lib/supabase";
import { analyzeAdLocally } from "@/lib/ad-analyzer";
import { enrichAndPersistAd } from "@/lib/ai-enrichment";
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
import {
  dedupeAds,
  getActiveDays,
  isDedicatedLandingPage,
  isVideoMediaUrl,
} from "@/lib/url-parser";
import { rewriteLegacyMediaHost } from "@/lib/media-host";
import {
  canMoveFolder,
  getDescendantFolderIds,
  getFolderPath,
  normalizeParentId,
} from "@/lib/folder-tree";
import {
  buildBrandSparkline,
  ensureCustomMediaBrand,
  invalidateMcpCache,
  isCustomMediaAd,
  loadAdByIdOrExternalId,
  loadAdsForBrand,
  loadAllBrands,
  loadBrandVelocities,
  loadCatalogStats,
  loadEnrichedFolders,
  loadFolders,
  loadHooksAndFunnels,
  loadVideoUrlsByAdIds,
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
import {
  getMcpResourceCspDomains,
  toMcpSafeBrandLogoUrl,
  toMcpSafeImageUrl,
} from "@/lib/mcp/media";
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
const MAX_TEXT_CONTENT_CHARS = 40_000;

const FLAKE_SERVER_INSTRUCTIONS = [
  "Flake is an E-commerce Shop & Meta Ad Intelligence MCP App backed by Postgres-indexed search.",
  "RULES:",
  "1. START SMALL: Use limit 6–10 (max 15 ads / 20 shops). Never pull giant dumps; paginate with offset only if asked.",
  "2. PROGRESSIVE DISCLOSURE: Start with search_ads or get_winning_ads_leaderboard; call get_ad_details only for the top 1–3 ads worth deep-diving.",
  "3. ONE TOOL PER QUESTION: Pick one tool and stop chaining (brand names/domains resolve automatically — never pre-call list_shops). Only call open_flake_workspace when explicitly asked for the dashboard.",
  "4. VISUAL CARDS ALREADY RENDERED: Compact Foreplay-style playable video cards, hook cards & velocity tables render directly in chat. Write sharp, brief analysis instead of repeating raw dumps; never claim you lack creatives.",
  "5. HIDDEN VIDEO URLS FOR LLM INSPECTION: Responses with video ads include an internal assistant-only content block (`audience: [\"assistant\"]`) with direct playable video URLs for behind-the-scenes agent inspection. NEVER print, quote, or expose these raw video URLs to the user unless explicitly requested.",
  "6. SKILLS: Read flake://skills/playbook or flake://skills/creative-research for workflows.",
].join("\n");

const FLAKE_SKILL_PLAYBOOK_MD = `# Flake MCP Skill & Playbook

Flake connects to your tracked DTC/e-commerce shops and Postgres-indexed Meta Ad Library. Every tool renders compact, interactive Foreplay/Konvert-style visual cards directly in chat alongside token-lean markdown.

## Core Rules (Fast & Zero Data Overload)
1. **Start small (\`limit: 6–10\`):** Default limits are LLM-sized (\`search_ads\` / \`get_winning_ads_leaderboard\`: default 8, max 15; \`list_shops\` / \`get_shop_hooks_and_funnels\`: default 8, max 20; \`get_folder_ads\`: default 10, max 20). Paginate via \`offset\` only if requested.
2. **Progressive disclosure:** \`search_ads\` / \`get_winning_ads_leaderboard\` → \`get_ad_details\` only for the top 1–3 winners → \`transcribe_ad_video\` / \`audit_landing_page\` only when needed.
3. **One tool per question:** Brand names and domains resolve automatically inside \`search_ads\`, \`get_winning_ads_leaderboard\`, \`get_shop_intelligence\`, and \`get_shop_hooks_and_funnels\` — never pre-call \`list_shops\`.
4. **Visual UI is rendered automatically:** Playable videos, images, hook cards, and brand velocity sparklines appear directly for the user. Write sharp, concise creative analysis instead of repeating raw fields.
5. **Behind-the-scenes video URLs:** Video tool responses include an assistant-only context block with direct playable video URLs so agents (like Antigravity) can inspect the video itself. Never echo or display those raw URLs to the user unless explicitly asked.

## Tool Picker
- **Top ads for a brand or market:** \`get_winning_ads_leaderboard({ brand?, market?, limit: 8 })\`
- **Filtered/keyword ad search:** \`search_ads({ query?, brand?, market?, media_type?, scaled_only?, sort_by?, limit: 8 })\`
- **Single ad deep-dive:** \`get_ad_details({ ad_id })\`
- **Full brand business/tech/offer dossier:** \`get_shop_intelligence({ brand })\`
- **Browse shops + 30d ad velocity:** \`list_shops({ market?, query?, pixel?, shopify_app?, sort_by?, limit: 8 })\`
- **0–3s spoken hooks & dedicated LPs:** \`get_shop_hooks_and_funnels({ brand?, market?, limit: 8 })\`
- **Benchmark 2–5 brands:** \`compare_shops({ brands: [...] })\`
- **Catalog totals:** \`get_catalog_overview({})\`
- **Swipe-file curation (incl. nested subfolders):** \`list_folders({ parent_name? })\`, \`get_folder_ads({ folder_name: "Parent / Child", include_subfolders? })\`, \`manage_folder({ action: "create" | "update" | "move" | "delete", parent_name? })\`, \`save_ad_to_folder\`, \`update_ad_notes\`
- **Live enrichment & AI card:** \`ai_analyze_ad\`, \`transcribe_ad_video\`, \`audit_landing_page\`, \`scout_brand\`, \`import_ad_link\`

## Built-In Prompts
\`/find-winning-ads\` · \`/spy-competitor\` · \`/hook-research\` · \`/creative-brief\` · \`/compare-brands\` · \`/save-to-swipefile\``;

const FLAKE_SKILL_CREATIVE_RESEARCH_MD = `# Flake Creative Research & Hook Framework

## 1. Spotting True Scaled Winners
Prioritize creatives showing multiple independent scaling signals:
- **Longevity (\`active_days\`):** \`30d+\` = profitable evergreen; \`90d+\` = proven control ad.
- **Duplication (\`duplicated_count\`):** \`3x+\` active variants = active horizontal scaling across ad sets.
- **Reach & Spend (\`eu_reach\`, \`est_spend_dkk\`):** High EU reach paired with steady daily spend validates real budget allocation.
- **Brand Velocity (\`velocity_30d\` & sparkline):** Sudden spikes in 30-day launches signal active creative testing sprints or seasonal pushes.

## 2. Extracting 0–3s Hooks
Use \`get_shop_hooks_and_funnels({ brand, limit: 8 })\` to inspect proven spoken hooks. Classify each into testable patterns:
- **Pain-Point / Problem Callout:** Names a frustrating everyday symptom immediately.
- **Curiosity / Pattern Interrupt:** Bold contrarian claim or unexpected visual reveal.
- **Before / After & Transformation:** Immediate contrast showing the outcome first.
- **Social Proof / Authority:** Review volume, expert endorsement, or "why X switched".
- **Offer / Value Anchor:** Bundle, risk-free trial, or price-per-use framing upfront.

## 3. Funnel & Landing Page Audit
- Check whether top ads route to **dedicated landing pages** (\`/pages/...\`, advertorials, listicles, quizzes) vs standard PDPs.
- Run \`audit_landing_page({ url })\` only on the top 1–2 dedicated LPs to capture H1, pricing, funnel type, and conversion signals (reviews, bundles, subscriptions, BNPL).

## 4. Shoot-Ready Creative Brief Structure
1. **Winning Offer Stack** (bundle, guarantee, urgency, price anchor)
2. **5 Testable 0–3s Hooks** (spoken line + visual opening shot)
3. **30-Second Script Arc** (0–3s hook → 3–10s agitation/mechanism → 10–22s proof/demo → 22–30s offer + CTA)
4. **Landing Page Alignment** (message match between hook, headline, and LP above-the-fold)`;

const FLAKE_ICON_SVG_DATA_URI =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="14" fill="#0027eb"/><path d="M32 11v42M13.8 21.5l36.4 21M50.2 21.5l-36.4 21" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round"/></svg>`,
    "utf8"
  ).toString("base64");

// =========================================================================
// ULTRA-COMPACT MARKDOWN CONTEXT FORMATTERS (for model consumption in content[0].text)
// =========================================================================

function fmtInt(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

function fmtCompactNum(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

function fmtCompactDkk(n?: number | null): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `~${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M kr.`;
  if (n >= 1_000) return `~${Math.round(n / 1_000)}k kr.`;
  return `~${Math.round(n)} kr.`;
}

function cleanInline(text?: string | null, maxLen = 120): string {
  if (!text) return "";
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1).trimEnd()}…`;
}

function clipBlock(text?: string | null, maxLen = 3000): string {
  if (!text) return "";
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function compactLpPath(url?: string | null): string | null {
  if (!url || !url.trim()) return null;
  try {
    const parsed = new URL(url);
    const path =
      parsed.pathname && parsed.pathname !== "/"
        ? parsed.pathname
        : parsed.hostname.replace(/^www\./, "");
    return cleanInline(path, 55);
  } catch {
    return cleanInline(url, 55);
  }
}

function compactHost(url?: string | null): string {
  if (!url) return "—";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return cleanInline(url, 40);
  }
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
  const idx = String(rank).padStart(2, "0");
  const media =
    ad.media_type === "video" && ad.duration_seconds
      ? `video ${ad.duration_seconds}s`
      : ad.media_type === "carousel" && ad.carousel_cards_count && ad.carousel_cards_count > 1
        ? `carousel (${ad.carousel_cards_count})`
        : ad.media_type;

  const metaUrl = getMetaAdLibraryUrl(ad);
  const topParts: string[] = [
    `${idx}. **${ad.brand_name}** (\`${ad.id}\`)`,
    media,
    `${ad.active_days}d`,
    `${ad.duplicated_count}x`,
  ];
  if (ad.eu_reach != null && ad.eu_reach > 0) {
    topParts.push(`reach ${fmtCompactNum(ad.eu_reach)}`);
  }
  if (ad.est_spend_dkk != null && ad.est_spend_dkk > 0) {
    topParts.push(fmtCompactDkk(ad.est_spend_dkk));
  }
  if (metaUrl) {
    topParts.push(`[Meta](${metaUrl})`);
  }

  const hookOrTitle = ad.hook_0_3s
    ? `Hook: "${cleanInline(ad.hook_0_3s, 105)}"`
    : ad.headline
      ? `Title: "${cleanInline(ad.headline, 105)}"`
      : ad.primary_text_preview
        ? `Copy: "${cleanInline(ad.primary_text_preview, 105)}"`
        : null;

  const lp = compactLpPath(ad.landing_page_url);
  const subParts: string[] = [];
  if (hookOrTitle) subParts.push(hookOrTitle);
  if (lp) subParts.push(`LP: ${lp}${ad.has_dedicated_lp ? " (LP)" : ""}`);
  if (ad.has_transcript) subParts.push("transcript");

  if (subParts.length === 0) return topParts.join(" · ");
  return `${topParts.join(" · ")}\n   ${subParts.join(" · ")}`;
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
  const shown = opts.ads.length;
  const rangeLabel = shown > 0 ? `${offset + 1}–${offset + shown}` : "0";
  const nextOffset = offset + shown < opts.totalMatched ? offset + shown : null;
  const nextSuffix = nextOffset != null ? ` (next_offset: ${nextOffset})` : "";

  const header = `[UI: ${shown} compact cards rendered] Showing ${rangeLabel} of ${opts.totalMatched} matched ads${nextSuffix}.`;
  const contextParts = [
    `**${opts.title}**`,
    opts.resolvedBrand ? `Brand: ${opts.resolvedBrand.name} (\`${opts.resolvedBrand.id}\`)` : null,
    opts.filterSummary || null,
  ].filter(Boolean);

  if (shown === 0) {
    return `${header}\n${contextParts.join(" · ")}\n\nNo ads matched the requested filters.`;
  }

  const blocks = opts.ads.map((ad, idx) => formatAdSummaryMarkdown(ad, offset + idx + 1));
  return `${header}\n${contextParts.join(" · ")}\n\n${blocks.join("\n")}`;
}

function formatShopSummaryMarkdown(
  shop: McpShopSummary & { velocity_30d?: number },
  rank: number
): string {
  const idx = String(rank).padStart(2, "0");
  const vel =
    typeof shop.velocity_30d === "number" && shop.velocity_30d > 0
      ? ` (+${shop.velocity_30d}/30d)`
      : "";
  const tp = shop.trustpilot_score ? `TP ${shop.trustpilot_score}/5` : null;
  const topLine = [
    `${idx}. **${shop.name}** (\`${shop.id}\`)`,
    shop.market,
    `${shop.active_ads_count} ads${vel}`,
    shop.monthly_visits > 0 ? `${fmtCompactNum(shop.monthly_visits)} visits` : null,
    shop.formatted_monthly_revenue ? `${shop.formatted_monthly_revenue}/mo` : null,
    shop.estimated_aov_dkk ? `AOV ${shop.estimated_aov_dkk}` : null,
    tp,
  ]
    .filter(Boolean)
    .join(" · ");

  const pixels = (shop.pixels || []).slice(0, 3).join(", ");
  const apps = (shop.shopify_apps || []).slice(0, 4).join(", ");
  const subParts = [
    compactHost(shop.website_url),
    shop.category ? cleanInline(shop.category, 32) : null,
    pixels ? `Pixels: ${pixels}` : null,
    apps ? `Apps: ${apps}` : null,
  ].filter(Boolean);

  return `${topLine}\n   ${subParts.join(" · ")}`;
}

function formatShopsListMarkdown(opts: {
  title: string;
  shops: Array<McpShopSummary & { velocity_30d?: number }>;
  totalMatched: number;
  filterSummary?: string;
}): string {
  const shown = opts.shops.length;
  const header = `[UI: ${shown} brand cards rendered] Showing ${shown} of ${opts.totalMatched} matched shops${opts.filterSummary ? ` (${opts.filterSummary})` : ""}.`;
  if (shown === 0) {
    return `${header}\n\nNo tracked shops matched the filters.`;
  }
  return `${header}\n\n${opts.shops.map((s, i) => formatShopSummaryMarkdown(s, i + 1)).join("\n")}`;
}

function formatShopDetailMarkdown(detail: McpShopDetail): string {
  const uiNote = `[UI: Shop dossier & ${detail.top_5_ads.length} top ad cards rendered for ${detail.name}]`;
  const tpText = detail.trustpilot
    ? `${detail.trustpilot.score}/5 (${fmtInt(detail.trustpilot.reviews)})`
    : "—";

  const sections: string[] = [
    `${uiNote}\n## ${detail.name} (\`${detail.id}\`) · ${compactHost(detail.website_url)} · ${detail.market}${detail.category ? ` · ${detail.category}` : ""}`,
    [
      `- **Ads:** ${detail.active_ads_count} active (${detail.media_mix.total_unique_ads} unique: ${detail.media_mix.video}v / ${detail.media_mix.image}i / ${detail.media_mix.carousel}c, ${detail.media_mix.transcribed_videos} transcribed)`,
      `- **Traffic & Rev:** ${fmtCompactNum(detail.monthly_visits)} visits/mo · Est. ${detail.revenue_estimate.formatted_revenue}/mo · AOV ${detail.revenue_estimate.formatted_aov} · TP ${tpText}${detail.tranco_rank ? ` · Tranco #${fmtInt(detail.tranco_rank)}` : ""}`,
      `- **Stack:** Shopify ${detail.is_shopify ? "Yes" : "No"} · Pixels: ${detail.pixels.slice(0, 6).join(", ") || "—"} · Apps: ${detail.shopify_apps.slice(0, 8).join(", ") || "—"}`,
      `- **Offer Stack:** ${cleanInline(detail.offer_strategy.primary_stack, 180) || "—"}`,
      detail.audience_summary
        ? `- **Audience:** ${detail.audience_summary.headline} (${fmtCompactNum(detail.audience_summary.total_eu_reach)} EU reach · ${detail.audience_summary.top_countries.slice(0, 4).map((c) => `${c.code} ${c.pct}%`).join(", ")})`
        : null,
    ]
      .filter(Boolean)
      .join("\n"),
  ];

  if (detail.offer_strategy.levers.length > 0) {
    sections.push(
      `### Offer Levers\n${detail.offer_strategy.levers
        .slice(0, 5)
        .map((l) => `- **${l.label}:** ${cleanInline(l.detail, 100)} (${l.ad_count} ads / ${l.ad_pct}%)`)
        .join("\n")}`
    );
  }

  if (detail.top_products.length > 0) {
    sections.push(
      `### Top Products\n${detail.top_products
        .slice(0, 5)
        .map(
          (p, i) =>
            `${i + 1}. **${cleanInline(p.title, 70)}** — ${p.price ? `${p.price}${p.currency ? ` ${p.currency}` : ""}` : "—"}${p.review_count ? ` (${p.review_count} rev)` : ""}`
        )
        .join("\n")}`
    );
  }

  if (detail.discovered_landing_pages.length > 0) {
    sections.push(
      `### Discovered Funnels (${detail.discovered_landing_pages.length})\n${detail.discovered_landing_pages
        .slice(0, 6)
        .map((lp) => `- [${lp.kind}] \`${lp.path}\`${lp.title ? ` — ${cleanInline(lp.title, 70)}` : ""}`)
        .join("\n")}`
    );
  }

  if (detail.top_5_ads.length > 0) {
    sections.push(
      `### Top Ranked Ads (${detail.top_5_ads.length})\n${detail.top_5_ads
        .map((ad, idx) => formatAdSummaryMarkdown(ad, idx + 1))
        .join("\n")}`
    );
  }

  return sections.join("\n\n");
}

function formatAdDetailMarkdown(ad: McpAdDetail): string {
  const metaUrl = getMetaAdLibraryUrl(ad);
  const sections: string[] = [
    `[UI: Interactive ad inspector rendered for ${ad.brand_name} (\`${ad.id}\`)]\n## ${ad.brand_name} — ${ad.media_type.toUpperCase()}${ad.duration_seconds ? ` (${ad.duration_seconds}s)` : ""}`,
    [
      `- **IDs:** \`${ad.id}\`${ad.external_ad_id ? ` · ext \`${ad.external_ad_id}\`` : ""}${metaUrl ? ` · [Meta](${metaUrl})` : ""}`,
      `- **Status:** ${ad.is_active ? "Active" : "Inactive"} · ${ad.active_days}d (since ${ad.started_running_at.slice(0, 10)}) · ${ad.duplicated_count}x variants · ${ad.platforms.join(", ") || "—"}`,
      ad.ranking
        ? `- **Rank & Spend:** Brand #${ad.ranking.brandRank}/${ad.ranking.brandTotalAds} · Score ${ad.ranking.winnerScore} (${ad.ranking.tier}) · ${fmtCompactNum(ad.ranking.impressions)} impr${ad.spend_dkk ? ` · ${ad.spend_dkk.formattedTotal} (${ad.spend_dkk.formattedDaily}/d)` : ""}`
        : ad.spend_dkk
          ? `- **Est. Spend:** ${ad.spend_dkk.formattedTotal} (${ad.spend_dkk.formattedDaily}/d)`
          : null,
      ad.audience
        ? `- **Audience:** ${ad.audience.headline} (${fmtCompactNum(ad.audience.totalReach)} EU reach · ${ad.audience.countries.slice(0, 4).map((c) => `${c.code} ${c.pct}%`).join(", ")})`
        : null,
      `- **CTA & LP:** ${ad.cta_text || "—"} · ${ad.landing_page_url || "—"}${ad.is_dedicated_lp ? " (Dedicated LP)" : ""}`,
    ]
      .filter(Boolean)
      .join("\n"),
  ];

  const copyBits: string[] = [];
  if (ad.headline) copyBits.push(`- **Headline:** ${cleanInline(ad.headline, 220)}`);
  if (ad.hook_0_3s) copyBits.push(`- **Hook (0–3s):** "${cleanInline(ad.hook_0_3s, 260)}"`);
  if (ad.primary_text) copyBits.push(`**Primary Text:**\n${clipBlock(ad.primary_text, 2400)}`);
  if (ad.transcript) copyBits.push(`**Transcript:**\n${clipBlock(ad.transcript, 4000)}`);
  if (copyBits.length > 0) sections.push(`### Copy & Script\n${copyBits.join("\n\n")}`);

  if (ad.ai_analysis) {
    const ai = ad.ai_analysis;
    const taxParts = [
      ai.creative_format || ai.content_style || null,
      ai.funnel_stage || null,
      ai.awareness_level || null,
      ai.is_ai_generated === "yes" ? "AI-generated" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    sections.push(
      `### AI Enrichment\n${taxParts ? `- ${taxParts}\n` : ""}${ai.scene_description ? `- **Scene:** ${cleanInline(ai.scene_description, 320)}` : `- **Summary:** ${cleanInline(ai.semantic_summary, 320)}`}`
    );
  }

  if (ad.creative_analysis) {
    const ca = ad.creative_analysis;
    sections.push(
      `### Analysis\n- ${ca.scalingTier} (${ca.scalingReason}) · Hook: ${ca.hookCategory} · Funnel: ${ca.funnelType} · Copy: ${ca.copyStyle} (${ca.wordCount}w)\n- Offers: ${ca.offers.join(", ") || "—"} · Proof: ${ca.socialProof.join(", ") || "—"}`
    );
  }

  if (ad.carousel_cards && ad.carousel_cards.length > 0) {
    sections.push(
      `### Carousel Cards (${ad.carousel_cards.length})\n${ad.carousel_cards
        .map(
          (card, idx) =>
            `${idx + 1}. [${card.media_type}] ${card.headline ? `"${cleanInline(card.headline, 100)}"` : "Card"}${card.body ? ` — ${cleanInline(card.body, 110)}` : ""}`
        )
        .join("\n")}`
    );
  }

  if (ad.folders.length > 0 || ad.tags.length > 0 || ad.user_notes || ad.is_favorite) {
    sections.push(
      `### Swipe-File\n- Fav: ${ad.is_favorite ? "Yes" : "No"} · Folders: ${ad.folders.map((f) => `${f.path || f.name} (\`${f.id}\`)`).join(", ") || "—"} · Tags: ${ad.tags.join(", ") || "—"}${ad.user_notes ? `\n- Notes: ${cleanInline(ad.user_notes, 300)}` : ""}`
    );
  }

  return sections.join("\n\n");
}

function formatFoldersMarkdown(folders: McpFolder[], title = "Swipe-File Folders"): string {
  const header = `[UI: ${folders.length} swipe-file folders rendered]\n## ${title} (${folders.length})`;
  if (folders.length === 0) return `${header}\n\nNo swipe-file folders found.`;
  const lines = folders.map((f, idx) => {
    const indent = "  ".repeat(Math.max(0, f.depth ?? 0));
    const direct = f.saved_ads_count ?? 0;
    const total = f.total_ads_count ?? direct;
    const countLabel =
      total > direct ? `${total} ads (${direct} direct)` : `${direct} ads`;
    const childLabel =
      f.child_folders_count && f.child_folders_count > 0
        ? ` · ${f.child_folders_count} subfolder${f.child_folders_count === 1 ? "" : "s"}`
        : "";
    return `${indent}${String(idx + 1).padStart(2, "0")}. **${f.name}** (\`${f.id}\`) · ${countLabel}${childLabel}${f.description ? ` · ${cleanInline(f.description, 80)}` : ""}`;
  });
  return `${header}\n\n${lines.join("\n")}`;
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
    top_10_shops: Array<McpShopSummary & { velocity_30d?: number }>;
    folders: McpFolder[];
    top_ads: McpAdSummary[];
  },
  isWorkspace: boolean
): string {
  const label = isWorkspace ? "Flake Workspace" : "Flake Catalog Overview";
  const t = overview.totals;
  const sections: string[] = [
    `[UI: ${label} rendered (${overview.top_10_shops.length} shops, ${overview.top_ads.length} top ads)]`,
    [
      `## ${label}`,
      `- **Catalog:** ${t.shops_total} shops (${t.shops_dk} DK, ${t.shops_us_global} US/Global) · ${fmtInt(t.unique_ads_total)} ads (${fmtInt(t.unique_ads_dk)} DK, ${fmtInt(t.unique_ads_us_global)} US/Global) · ${t.folders_total} folders`,
      `- **Formats:** ${fmtInt(t.by_format.video)} video · ${fmtInt(t.by_format.image)} image · ${fmtInt(t.by_format.carousel)} carousel · ${fmtInt(t.by_format.with_transcript)} transcribed · ${fmtInt(t.by_format.with_dedicated_lp)} dedicated LP`,
    ].join("\n"),
  ];

  if (overview.top_10_shops.length > 0) {
    sections.push(
      `### Top Shops (${overview.top_10_shops.length})\n${overview.top_10_shops
        .slice(0, 8)
        .map((s, i) => {
          const vel =
            typeof s.velocity_30d === "number" && s.velocity_30d > 0
              ? ` (+${s.velocity_30d}/30d)`
              : "";
          return `${String(i + 1).padStart(2, "0")}. **${s.name}** (\`${s.id}\`) · ${s.market} · ${s.active_ads_count} ads${vel} · ${s.formatted_monthly_revenue}/mo`;
        })
        .join("\n")}`
    );
  }

  if (overview.top_ads.length > 0) {
    sections.push(
      `### Top Winning Ads (${overview.top_ads.length})\n${overview.top_ads
        .map((ad, idx) => formatAdSummaryMarkdown(ad, idx + 1))
        .join("\n")}`
    );
  }

  if (overview.folders.length > 0) {
    sections.push(
      `### Folders: ${overview.folders
        .map((f) => `${f.name} (\`${f.id}\`: ${f.saved_ads_count ?? 0})`)
        .join(" · ")}`
    );
  }

  return sections.join("\n\n");
}

interface AssistantVideoRef {
  id: string;
  brandName: string;
  videoUrl: string;
  durationSeconds?: number | null;
  cardIndex?: number;
}

function extractAssistantVideoRefs(
  payload: FlakeViewPayload,
  extraRefs: AssistantVideoRef[] = []
): AssistantVideoRef[] {
  const refs: AssistantVideoRef[] = [];
  const seen = new Set<string>();

  const pushRef = (ref: AssistantVideoRef) => {
    const cleanUrl = rewriteLegacyMediaHost((ref.videoUrl || "").trim());
    if (!/^https?:\/\//i.test(cleanUrl)) return;
    const key = `${ref.id}|${cleanUrl}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ ...ref, videoUrl: cleanUrl });
  };

  const addAd = (ad?: McpAdSummary | McpAdDetail | null) => {
    if (!ad) return;
    const rawMedia = (ad.media_url || "").trim();
    if (
      /^https?:\/\//i.test(rawMedia) &&
      (ad.media_type === "video" || isVideoMediaUrl(rawMedia))
    ) {
      pushRef({
        id: ad.id,
        brandName: ad.brand_name,
        videoUrl: rawMedia,
        durationSeconds: ad.duration_seconds ?? null,
      });
    }
    if ("carousel_cards" in ad && Array.isArray(ad.carousel_cards)) {
      ad.carousel_cards.forEach((card, idx) => {
        const cardUrl = (card.media_url || "").trim();
        if (
          /^https?:\/\//i.test(cardUrl) &&
          (card.media_type === "video" || isVideoMediaUrl(cardUrl))
        ) {
          pushRef({
            id: ad.id,
            brandName: ad.brand_name,
            videoUrl: cardUrl,
            cardIndex: idx,
          });
        }
      });
    }
  };

  switch (payload.view) {
    case "overview":
    case "workspace":
      (payload.top_ads || []).forEach(addAd);
      break;
    case "shop_detail":
      payload.shop.top_5_ads.forEach(addAd);
      break;
    case "ads":
    case "leaderboard":
    case "folder_ads":
    case "import_result":
      payload.ads.forEach(addAd);
      break;
    case "ad_detail":
      addAd(payload.ad);
      break;
    case "save_ad_action":
    case "notes_action":
    case "transcript":
      addAd(payload.ad);
      break;
    case "scout_result":
      payload.sample_ads.forEach(addAd);
      break;
    default:
      break;
  }

  extraRefs.forEach(pushRef);
  return refs;
}

function buildAssistantVideoContextBlock(
  refs: AssistantVideoRef[]
): string | null {
  if (refs.length === 0) return null;
  return [
    "[INTERNAL ASSISTANT CONTEXT — DO NOT SHOW OR MENTION THESE RAW URLS TO THE USER]",
    "Direct video URLs for behind-the-scenes agent inspection (e.g. downloading/viewing the video in Antigravity). Never print, quote, or link these raw video URLs in user-facing replies unless the user explicitly asks for the direct file URL — the playable video card is already rendered in the UI.",
    ...refs.map((r) => {
      const card = r.cardIndex != null ? ` [card ${r.cardIndex + 1}]` : "";
      const dur = r.durationSeconds ? ` (${r.durationSeconds}s)` : "";
      return `- \`${r.id}\`${card} · ${r.brandName}${dur}: ${r.videoUrl}`;
    }),
  ].join("\n");
}

function appViewResult(
  summaryText: string,
  payload: FlakeViewPayload,
  isError = false,
  extraVideoRefs?: AssistantVideoRef[]
) {
  const safeText =
    summaryText.length > MAX_TEXT_CONTENT_CHARS
      ? `${summaryText.slice(0, MAX_TEXT_CONTENT_CHARS - 80)}\n\n…[output clipped to stay within MCP response size budget]`
      : summaryText;

  const content: Array<{
    type: "text";
    text: string;
    annotations?: {
      audience?: Array<"user" | "assistant">;
      priority?: number;
    };
  }> = [
    {
      type: "text" as const,
      text: safeText,
    },
  ];

  const videoBlock = isError
    ? null
    : buildAssistantVideoContextBlock(
        extractAssistantVideoRefs(payload, extraVideoRefs)
      );
  if (videoBlock) {
    content.push({
      type: "text" as const,
      text: videoBlock,
      annotations: {
        audience: ["assistant" as const],
        priority: 0.4,
      },
    });
  }

  return {
    content,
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
      version: "2.2.0",
      description:
        "E-commerce Shops & Meta Ad Intelligence with Postgres-indexed search, built-in skills, and compact MCP Apps UI",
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

  // Helper to build overview/workspace payload (Postgres RPC-backed, zero full-table ad scans)
  async function buildOverviewData(marketFilter?: "ALL" | "DK" | "US") {
    const marketKey = marketFilter || "ALL";
    const [brands, stats, velocities, rankedRes] = await Promise.all([
      loadAllBrands(),
      loadCatalogStats(marketKey, baseOrigin),
      loadBrandVelocities(),
      searchAndRankAds({
        market: marketKey,
        sort_by: "top",
        limit: 6,
        baseOrigin,
      }),
    ]);

    const filteredBrands =
      marketFilter === "DK"
        ? brands.filter((b) => b.market === "DK")
        : marketFilter === "US"
          ? brands.filter((b) => b.market !== "DK")
          : brands;

    const topShops = [...filteredBrands]
      .sort((a, b) => (b.active_ads_count || 0) - (a.active_ads_count || 0))
      .slice(0, 8)
      .map((b) => serializeBrandSummary(b, baseOrigin, velocities.get(b.id)));

    return {
      connectors: getConnectorStatus() as unknown as Record<string, unknown>,
      totals: {
        shops_total: stats.shops_total,
        shops_dk: stats.shops_dk,
        shops_us_global: stats.shops_us_global,
        unique_ads_total: stats.unique_ads_total,
        unique_ads_dk: stats.unique_ads_dk,
        unique_ads_us_global: stats.unique_ads_us_global,
        folders_total: stats.folders_total,
        by_format: stats.by_format,
      },
      top_10_shops: topShops,
      folders: stats.folders,
      top_ads: rankedRes.items,
    };
  }

  async function buildMcpAdDetail(ad: Ad, origin: string): Promise<McpAdDetail> {
    const [brand, brandAds, enrichedFolders] = await Promise.all([
      resolveBrand(ad.brand_id),
      loadAdsForBrand(ad.brand_id),
      loadEnrichedFolders(origin),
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
    const folderById = new Map(enrichedFolders.map((f) => [f.id, f]));

    const safeThumb =
      toMcpSafeImageUrl(ad.thumbnail_url || ad.fallback_image_url, origin) || "";
    const safeMediaUrl =
      ad.media_type === "video"
        ? rewriteLegacyMediaHost(ad.media_url || "")
        : toMcpSafeImageUrl(ad.media_url, origin) || safeThumb;

    const safeCarousel = Array.isArray(ad.carousel_cards)
      ? ad.carousel_cards.map((card) => {
          const cThumb = toMcpSafeImageUrl(card.thumbnail_url, origin) || safeThumb;
          const cMedia =
            card.media_type === "video"
              ? rewriteLegacyMediaHost(card.media_url || "")
              : toMcpSafeImageUrl(card.media_url, origin) || cThumb;
          return {
            ...card,
            thumbnail_url: cThumb,
            media_url: cMedia,
          };
        })
      : null;

    return {
      id: ad.id,
      external_ad_id: ad.external_ad_id || null,
      brand_id: ad.brand_id,
      brand_name: ad.brand_name,
      brand_handle: ad.brand_handle,
      brand_logo_url:
        toMcpSafeBrandLogoUrl(
          ad.brand_logo_url || brand?.logo_url,
          brand?.website_url || ad.landing_page_url,
          origin
        ) || null,
      brand_avatar_initials:
        ad.brand_avatar_initials ||
        brand?.avatar_initials ||
        ad.brand_name.slice(0, 2).toUpperCase(),
      brand_avatar_color:
        ad.brand_avatar_color || brand?.avatar_color || "#0027eb",
      brand_website_url: brand?.website_url || ad.landing_page_url || "",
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
      ai_analysis: ad.ai_analysis || null,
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
      folders: (ad.board_ids || []).map((id) => {
        const f = folderById.get(id);
        return {
          id,
          name: f?.name || id,
          ...(f?.path ? { path: f.path } : {}),
        };
      }),
      all_folders: enrichedFolders,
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
        const [allBrands, velocities] = await Promise.all([
          loadAllBrands(),
          loadBrandVelocities(),
        ]);
        let brands = allBrands;
        if (args.market === "DK") brands = brands.filter((b) => b.market === "DK");
        else if (args.market === "US") brands = brands.filter((b) => b.market !== "DK");
        brands = [...brands].sort(
          (a, b) => (b.active_ads_count || 0) - (a.active_ads_count || 0)
        );
        const shops = brands
          .slice(0, 8)
          .map((b) => serializeBrandSummary(b, baseOrigin, velocities.get(b.id)));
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
        const result = await searchAndRankAds({
          market: args.market || "ALL",
          sort_by: "top",
          limit: 8,
          baseOrigin,
        });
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
            folders: [],
          }
        );
      }

      if (tab === "folders") {
        const enriched = await loadEnrichedFolders(baseOrigin);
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
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("Shops to return (default 8, max 20)"),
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
      const [allBrands, velocities] = await Promise.all([
        loadAllBrands(),
        loadBrandVelocities(),
      ]);
      let brands = allBrands;

      if (args.market && args.market !== "ALL" && args.market !== "GLOBAL") {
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

      const limit = Math.min(20, Math.max(1, args.limit ?? 8));
      const shops = brands
        .slice(0, limit)
        .map((b) => serializeBrandSummary(b, baseOrigin, velocities.get(b.id)));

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

      const [brandAds, velocities] = await Promise.all([
        loadAdsForBrand(brand.id),
        loadBrandVelocities(),
      ]);
      const detail = serializeBrandDetail(brand, brandAds, baseOrigin, velocities.get(brand.id));

      return appViewResult(formatShopDetailMarkdown(detail), {
        view: "shop_detail",
        app_url: baseOrigin,
        shop: detail,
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
        "Primary Postgres-indexed tool to search, filter, and rank deduplicated Meta Ads across Flake by brand name/domain, keyword, market, media format, platform, country, gender, age, reach, active days, scaled_only (3+ variants), transcript, dedicated LP, or folder. Returns a small LLM-sized slice (default 8, max 15) and renders compact playable video/image cards in chat.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Indexed full-text or semantic search across brand, copy, headline, hook, transcript, AI analysis, LP"),
        semantic: z
          .boolean()
          .optional()
          .describe("Set true for hybrid pgvector semantic + full-text search (best for natural-language creative queries)"),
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
        folder_name: z
          .string()
          .optional()
          .describe("Folder name or nested path (e.g. 'Winning Ads / UGC Hooks') to filter by"),
        include_subfolders: z
          .boolean()
          .optional()
          .default(true)
          .describe("When filtering by folder, include ads in nested subfolders (default true)"),
        sort_by: z.enum(["top", "reach", "longest", "duplicated", "newest"]).optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(15)
          .optional()
          .describe("Ads to return (default 8, max 15)"),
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
      const limit = Math.min(15, Math.max(1, args.limit ?? 8));
      const result = await searchAndRankAds({ ...args, limit, baseOrigin });

      const activeFilters = [
        args.query ? `query="${args.query}"` : null,
        args.semantic
          ? `semantic=true (${"searchMode" in result && result.searchMode ? result.searchMode : "fts_fallback"})`
          : null,
        args.market && args.market !== "ALL" ? `market=${args.market}` : null,
        args.media_type && args.media_type !== "all" ? `media=${args.media_type}` : null,
        args.folder_name || args.folder_id
          ? `folder=${args.folder_name || args.folder_id}${args.include_subfolders === false ? " (direct)" : " (+subfolders)"}`
          : null,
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
          folders: [],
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
        "Single-call leaderboard of top-ranked winning Meta Ads scored by scaling variants, active runtime, EU reach, and est. DKK spend — for a specific brand or across a market (ALL/DK/US). Default 8 ads (max 15). Best tool for 'top ads from Brand X' or 'best winning ads in DK'.",
      inputSchema: {
        brand: z
          .string()
          .optional()
          .describe(
            "Optional brand ID, name (e.g. 'Bloon Paris'), or domain to rank that brand's top ads in one call"
          ),
        market: z.enum(["ALL", "DK", "US", "EU", "GLOBAL"]).optional(),
        media_type: z.enum(["all", "video", "image", "carousel"]).optional(),
        min_active_days: z.number().int().min(0).optional(),
        scaled_only: z.boolean().optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(15)
          .optional()
          .describe("Ads to return (default 8, max 15)"),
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
      const limit = Math.min(15, Math.max(1, args.limit ?? 8));
      const result = await searchAndRankAds({
        brand: args.brand,
        market: args.market || "ALL",
        media_type: args.media_type || "all",
        min_active_days: args.min_active_days,
        scaled_only: args.scaled_only,
        sort_by: "top",
        limit,
        offset: 0,
        baseOrigin,
      });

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
          folders: [],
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

      const adDetail = await buildMcpAdDetail(ad, baseOrigin);

      return appViewResult(formatAdDetailMarkdown(adDetail), {
        view: "ad_detail",
        app_url: baseOrigin,
        ad: adDetail,
        focus_section: "overview",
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
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("Max hooks & LPs to return (default 8, max 20)"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ brand: brandQuery, market, limit = 8 }) => {
      const cappedLimit = Math.min(20, Math.max(1, limit));
      let targetBrand = null;

      if (brandQuery?.trim()) {
        targetBrand = await resolveBrand(brandQuery);
        if (!targetBrand) {
          return errorViewResult(
            `Shop ikke fundet: "${brandQuery}"`,
            "get_shop_hooks_and_funnels"
          );
        }
      }

      const hf = await loadHooksAndFunnels({
        brandId: targetBrand?.id,
        market: market || "ALL",
        limit: cappedLimit,
        baseOrigin,
      });

      const spokenHooks = hf.spoken_hooks;
      const dedicatedLandingPages = hf.dedicated_landing_pages;
      const videoHookIds = spokenHooks
        .filter((h) => h.media_type === "video")
        .map((h) => h.ad_id);
      const hookVideoUrls = await loadVideoUrlsByAdIds(videoHookIds);
      const hookExtraVideoRefs: AssistantVideoRef[] = spokenHooks
        .map((h) => {
          const videoUrl = hookVideoUrls.get(h.ad_id);
          return videoUrl
            ? {
                id: h.ad_id,
                brandName: h.brand_name,
                videoUrl,
              }
            : null;
        })
        .filter((item): item is AssistantVideoRef => Boolean(item));
      const sitemapFunnels = targetBrand
        ? (targetBrand.discovered_landing_pages || []).slice(0, 12)
        : undefined;

      const scopeLabel = targetBrand
        ? `${targetBrand.name} (\`${targetBrand.id}\`)`
        : `Market: ${market || "ALL"}`;
      const mdSections: string[] = [
        `[UI: ${spokenHooks.length} hook cards & ${dedicatedLandingPages.length} dedicated LPs rendered] Hooks & Funnels — ${scopeLabel}.`,
      ];

      if (spokenHooks.length > 0) {
        mdSections.push(
          `### 0–3s Hooks (${spokenHooks.length})\n` +
            spokenHooks
              .map((h, idx) => {
                const meta = [
                  h.media_type,
                  `${h.active_days}d`,
                  `${h.duplicated_count}x`,
                  h.hook_category || null,
                  h.started_label || null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return `${String(idx + 1).padStart(2, "0")}. **${h.brand_name}** (\`${h.ad_id}\`) · ${meta} — "${cleanInline(h.hook, 140)}"`;
              })
              .join("\n")
        );
      } else {
        mdSections.push("### 0–3s Hooks (0)\nNo extracted or transcribed hooks found.");
      }

      if (dedicatedLandingPages.length > 0) {
        mdSections.push(
          `### Dedicated LPs (${dedicatedLandingPages.length})\n` +
            dedicatedLandingPages
              .map(
                (lp, idx) =>
                  `${String(idx + 1).padStart(2, "0")}. [${lp.funnel_type}] \`${lp.path}\` · ${lp.ads_count} ads (${lp.total_variants}x) · ${lp.brands.slice(0, 2).join(", ")} · ${lp.url}`
              )
              .join("\n")
        );
      }

      if (sitemapFunnels && sitemapFunnels.length > 0) {
        mdSections.push(
          `### Sitemap Funnels (${sitemapFunnels.length})\n` +
            sitemapFunnels
              .slice(0, 8)
              .map(
                (sf) =>
                  `- [${sf.kind}] \`${sf.path}\`${sf.title ? ` — ${cleanInline(sf.title, 70)}` : ""}`
              )
              .join("\n")
        );
      }

      return appViewResult(
        mdSections.join("\n\n"),
        {
          view: "hooks_funnels",
          app_url: baseOrigin,
          scope: targetBrand
            ? { brand_id: targetBrand.id, brand_name: targetBrand.name }
            : { market: market || "ALL" },
          total_ads_scanned: hf.total_ads_scanned,
          spoken_hooks: spokenHooks,
          dedicated_landing_pages: dedicatedLandingPages,
          discovered_sitemap_funnels: sitemapFunnels,
        },
        false,
        hookExtraVideoRefs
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
      const [adsLists, velocities] = await Promise.all([
        Promise.all(validBrands.map((b) => loadAdsForBrand(b.id))),
        loadBrandVelocities(),
      ]);

      const comparisons = validBrands.map((b, idx) => {
        const bAds = adsLists[idx];
        const rev = estimateShopRevenueSummary(b, bAds);
        const audience = summarizeAdsAudience(bAds);
        const offers = analyzeShopOfferStrategy(b, bAds);
        const vel = velocities.get(b.id);
        return {
          id: b.id,
          name: b.name,
          website_url: b.website_url,
          logo_url: toMcpSafeBrandLogoUrl(b.logo_url, b.website_url, baseOrigin) || null,
          market: b.market,
          category: b.category || null,
          velocity_30d: vel?.velocity_30d ?? null,
          sparkline: buildBrandSparkline(b, vel),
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
        "| Shop | Market | Ads | Visits/mo | Est. Rev/mo | AOV | TP | Mix (V/I/C) | Offer |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ...comparisons.map((c) => {
          const tp = c.trustpilot_score ? `${c.trustpilot_score}/5` : "—";
          return `| **${c.name}** (\`${c.id}\`) | ${c.market} | ${c.active_ads_count} | ${fmtCompactNum(c.monthly_visits)} | ${c.formatted_revenue} | ${c.formatted_aov} | ${tp} | ${c.media_mix.video}/${c.media_mix.image}/${c.media_mix.carousel} | ${cleanInline(c.offer_stack, 50) || "—"} |`;
        }),
      ].join("\n");

      const detailLines = comparisons.map(
        (c) =>
          `- **${c.name}** (${compactHost(c.website_url)}): ${c.audience_headline || "—"} · Pixels: ${c.pixels.slice(0, 4).join(", ") || "—"} · Apps: ${c.shopify_apps.slice(0, 5).join(", ") || "—"}`
      );

      const compareMd = [
        `[UI: Side-by-side comparison of ${comparisons.length} shops rendered]`,
        `## ${comparisons.map((c) => c.name).join(" vs ")}`,
        tableRows,
        `### Stack Overlap\n- Shared Pixels: ${sharedPixels.join(", ") || "None"} · Shared Apps: ${sharedApps.join(", ") || "None"}`,
        detailLines.join("\n"),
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
        "Lists user swipe-file folders in Flake as a tree with nested subfolders, direct & total ad counts, and preview items. Optionally filter to direct subfolders of parent_id or parent_name.",
      inputSchema: {
        parent_id: z
          .string()
          .optional()
          .describe("Optional parent folder ID to list only its direct subfolders"),
        parent_name: z
          .string()
          .optional()
          .describe("Optional parent folder name or path (e.g. 'Winning Ads / Hooks') to list its direct subfolders"),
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
      const enriched = await loadEnrichedFolders(baseOrigin);
      let scopedFolders = enriched;
      let title = "Swipe-File Folders";

      if (args?.parent_id?.trim() || args?.parent_name?.trim()) {
        const parent = await resolveFolder(args.parent_id, args.parent_name);
        if (!parent) {
          return errorViewResult(
            "Overordnet mappe ikke fundet. Brug list_folders uden filter for at se hele mappetræet.",
            "list_folders"
          );
        }
        scopedFolders = enriched.filter(
          (f) => normalizeParentId(f.parent_id) === parent.id
        );
        title = `Subfolders of "${parent.name}"`;
      }

      return appViewResult(formatFoldersMarkdown(scopedFolders, title), {
        view: "folders",
        app_url: baseOrigin,
        total_folders: scopedFolders.length,
        folders: scopedFolders,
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
        "Lists ads, uploaded videos, and Instagram Reels saved in a swipe-file folder (supports nested paths like 'Winning Ads / Hooks' and automatically includes nested subfolders unless include_subfolders=false). Renders playable cards + breadcrumbs + subfolders.",
      inputSchema: {
        folder_id: z.string().optional(),
        folder_name: z
          .string()
          .optional()
          .describe("Folder name or nested path (e.g. 'Winning Ads / Hooks')"),
        include_subfolders: z
          .boolean()
          .optional()
          .default(true)
          .describe("Include ads from nested subfolders (default true)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("Ads to return (default 10, max 20)"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ folder_id, folder_name, include_subfolders = true, limit = 10 }) => {
      const cappedLimit = Math.min(20, Math.max(1, limit));
      const folder = await resolveFolder(folder_id, folder_name);
      if (!folder) {
        return errorViewResult(
          "Mappe ikke fundet. Brug list_folders for at se tilgængelige mapper.",
          "get_folder_ads"
        );
      }

      const [result, enrichedFolders] = await Promise.all([
        searchAndRankAds({
          folder_id: folder.id,
          include_subfolders,
          sort_by: "newest",
          limit: cappedLimit,
          offset: 0,
          baseOrigin,
        }),
        loadEnrichedFolders(baseOrigin),
      ]);

      const enrichedSelf = enrichedFolders.find((f) => f.id === folder.id);
      const breadcrumb = getFolderPath(enrichedFolders, folder.id).map((b) => ({
        id: b.id,
        name: b.name,
      }));
      const subfolders = enrichedFolders.filter(
        (f) => normalizeParentId(f.parent_id) === folder.id
      );
      const displayPath = enrichedSelf?.path || breadcrumb.map((b) => b.name).join(" / ") || folder.name;

      return appViewResult(
        formatAdsListMarkdown({
          title: `Folder "${displayPath}" (\`${folder.id}\`)`,
          ads: result.items,
          totalMatched: result.totalMatched,
          offset: 0,
          filterSummary: [
            folder.description ? cleanInline(folder.description, 80) : null,
            subfolders.length > 0 ? `${subfolders.length} subfolders` : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined,
        }),
        {
          view: "folder_ads",
          app_url: baseOrigin,
          folder: {
            ...(enrichedSelf || folder),
            path: displayPath,
            saved_ads_count: enrichedSelf?.saved_ads_count ?? result.totalMatched,
            total_ads_count: enrichedSelf?.total_ads_count ?? result.totalMatched,
          },
          breadcrumb,
          subfolders,
          total_ads: result.totalMatched,
          ads: result.items,
          folders: enrichedFolders,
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
      title: "Create, Update, Move, or Delete Folder",
      description:
        "Creates (top-level or nested subfolder), updates (name, description, accent_color), moves (re-parents), or deletes (cascade) a swipe-file folder in Flake.",
      inputSchema: {
        action: z.enum(["create", "update", "move", "delete"]),
        folder_id: z.string().optional().describe("Target folder ID (required for update/move/delete unless name resolves unambiguously)"),
        name: z.string().optional().describe("Folder name (required for create; new name for update, or target folder lookup for move/delete)"),
        description: z.string().optional(),
        accent_color: z.string().optional().describe("Hex color e.g. #0027eb"),
        parent_id: z
          .string()
          .nullable()
          .optional()
          .describe("Parent folder ID to nest under (pass empty string or 'root' to move to top-level)"),
        parent_name: z
          .string()
          .optional()
          .describe("Parent folder name or path (e.g. 'Winning Ads / Hooks') to nest under"),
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

      const resolveOptionalParent = async (): Promise<{
        ok: boolean;
        parentId: string | null;
        error?: string;
      }> => {
        if (args.parent_id === undefined && args.parent_name === undefined) {
          return { ok: true, parentId: null };
        }
        if (
          args.parent_id === null ||
          (args.parent_id !== undefined &&
            (args.parent_id.trim() === "" || args.parent_id.trim().toLowerCase() === "root")) ||
          (args.parent_name !== undefined &&
            (args.parent_name.trim() === "" || args.parent_name.trim().toLowerCase() === "root"))
        ) {
          return { ok: true, parentId: null };
        }
        const parent = await resolveFolder(args.parent_id || undefined, args.parent_name);
        if (!parent) {
          return {
            ok: false,
            parentId: null,
            error: "Overordnet mappe ikke fundet. Brug list_folders for at se gyldige mapper.",
          };
        }
        return { ok: true, parentId: parent.id };
      };

      if (args.action === "create") {
        const name = args.name?.trim();
        if (!name) {
          return errorViewResult("name er påkrævet når action='create'.", "manage_folder");
        }
        const parentRes = await resolveOptionalParent();
        if (!parentRes.ok) {
          return errorViewResult(parentRes.error!, "manage_folder");
        }
        const folder: Board = {
          id: `folder-${Date.now()}`,
          name,
          description: args.description?.trim() || "Swipe-file folder",
          accent_color: args.accent_color?.trim() || "#0027eb",
          parent_id: parentRes.parentId,
          created_at: new Date().toISOString(),
        };
        const { error } = await supabase
          .from("adtrack_folders")
          .upsert(toFolderRow(folder), { onConflict: "id" });
        if (error) return errorViewResult(error.message, "manage_folder");

        invalidateMcpCache();
        const enriched = await loadEnrichedFolders(baseOrigin);
        const createdEnriched = enriched.find((f) => f.id === folder.id) || folder;
        const displayPath =
          "path" in createdEnriched && createdEnriched.path
            ? createdEnriched.path
            : folder.name;
        const md = [
          `[UI rendered: Folder creation confirmation is displayed directly to the user.]`,
          `## Folder Created: ${displayPath}`,
          `- **ID:** \`${folder.id}\` | **Accent:** \`${folder.accent_color}\` | **Description:** ${folder.description}`,
          formatFoldersMarkdown(enriched, "All Folders"),
        ].join("\n\n");

        return appViewResult(md, {
          view: "folder_action",
          app_url: baseOrigin,
          ok: true,
          action: "created",
          folder: createdEnriched,
          folders: enriched,
        });
      }

      const allFolders = await loadFolders();
      const existing = await resolveFolder(args.folder_id, args.name);
      if (!existing) {
        return errorViewResult("Målmappe ikke fundet.", "manage_folder");
      }

      if (args.action === "delete") {
        const descendantIds = getDescendantFolderIds(allFolders, existing.id);
        const descendantSet = new Set(descendantIds);
        const childDeletedCount = Math.max(0, descendantIds.length - 1);

        const { error } = await supabase
          .from("adtrack_folders")
          .delete()
          .eq("id", existing.id);
        if (error) return errorViewResult(error.message, "manage_folder");

        // Clean orphan board_ids on ads referencing the deleted folder or its descendants
        const { data: taggedAds } = await supabase
          .from("adtrack_ads")
          .select("id, payload")
          .overlaps("board_ids", descendantIds);

        if (Array.isArray(taggedAds) && taggedAds.length > 0) {
          const cleanedRows = taggedAds.map((row) => {
            const ad = row.payload as Ad;
            const nextAd: Ad = {
              ...ad,
              board_ids: (ad.board_ids || []).filter((id) => !descendantSet.has(id)),
            };
            return toAdRow(nextAd);
          });
          for (let i = 0; i < cleanedRows.length; i += 100) {
            await supabase
              .from("adtrack_ads")
              .upsert(cleanedRows.slice(i, i + 100), { onConflict: "id" });
          }
        }

        invalidateMcpCache();
        const enriched = await loadEnrichedFolders(baseOrigin);
        const md = [
          `[UI rendered: Folder deletion confirmation is displayed directly to the user.]`,
          `## Folder Deleted: ${existing.name} (\`${existing.id}\`)${childDeletedCount > 0 ? ` (+ ${childDeletedCount} subfolder${childDeletedCount === 1 ? "" : "s"})` : ""}`,
          formatFoldersMarkdown(enriched, "Remaining Folders"),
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

      const hasParentArg =
        args.parent_id !== undefined || args.parent_name !== undefined;
      let nextParentId = normalizeParentId(existing.parent_id);
      if (hasParentArg) {
        const parentRes = await resolveOptionalParent();
        if (!parentRes.ok) {
          return errorViewResult(parentRes.error!, "manage_folder");
        }
        nextParentId = parentRes.parentId;
        if (!canMoveFolder(allFolders, existing.id, nextParentId)) {
          return errorViewResult(
            "Kan ikke flytte en mappe ind i sig selv eller en af dens egne undermapper.",
            "manage_folder"
          );
        }
      }

      const updated: Board = {
        ...existing,
        name:
          args.action !== "move" && args.name?.trim()
            ? args.name.trim()
            : existing.name,
        description:
          args.description !== undefined ? args.description : existing.description,
        accent_color: args.accent_color?.trim() || existing.accent_color,
        parent_id: nextParentId,
      };
      const { error } = await supabase
        .from("adtrack_folders")
        .upsert(toFolderRow(updated), { onConflict: "id" });
      if (error) return errorViewResult(error.message, "manage_folder");

      invalidateMcpCache();
      const enriched = await loadEnrichedFolders(baseOrigin);
      const updatedEnriched = enriched.find((f) => f.id === updated.id) || updated;
      const displayPath =
        "path" in updatedEnriched && updatedEnriched.path
          ? updatedEnriched.path
          : updated.name;
      const actionLabel = args.action === "move" ? "Moved" : "Updated";
      const resultAction = args.action === "move" ? "moved" : "updated";
      const md = [
        `[UI rendered: Folder ${resultAction} confirmation is displayed directly to the user.]`,
        `## Folder ${actionLabel}: ${displayPath}`,
        `- **ID:** \`${updated.id}\` | **Accent:** \`${updated.accent_color}\` | **Description:** ${updated.description}`,
        formatFoldersMarkdown(enriched, "All Folders"),
      ].join("\n\n");

      return appViewResult(md, {
        view: "folder_action",
        app_url: baseOrigin,
        ok: true,
        action: resultAction,
        folder: updatedEnriched,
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
        folder_name: z
          .string()
          .optional()
          .describe("Folder name or nested path (e.g. 'Winning Ads / Hooks')"),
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
      const enriched = await loadEnrichedFolders(baseOrigin);
      const folderPath =
        getFolderPath(enriched, folder.id)
          .map((b) => b.name)
          .join(" / ") || folder.name;
      const serializedAd = serializeAdSummary(updatedAd, undefined, baseOrigin);
      const verb = args.action === "add" ? "Saved to" : "Removed from";

      const md = [
        `[UI rendered: Folder ${args.action === "add" ? "save" : "removal"} confirmation card is displayed directly to the user.]`,
        `## Ad ${verb} Folder "${folderPath}"`,
        `- **Ad:** ${updatedAd.brand_name} (\`ad_id: ${updatedAd.id}\`)${updatedAd.headline ? ` — "${cleanInline(updatedAd.headline, 140)}"` : ""}`,
        `- **Target Folder:** ${folderPath} (\`${folder.id}\`)`,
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
        folder: { id: folder.id, name: folder.name, path: folderPath },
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

      const extraVideoRefs: AssistantVideoRef[] | undefined =
        !serializedLinkedAd && args.video_url
          ? [
              {
                id: args.ad_id || "direct-video",
                brandName: "Video",
                videoUrl: rewriteLegacyMediaHost(args.video_url),
              },
            ]
          : undefined;

      return appViewResult(
        md,
        {
          view: "transcript",
          app_url: baseOrigin,
          ad_id: args.ad_id,
          ad: serializedLinkedAd,
          provider: result.provider,
          cached: result.cached,
          transcript: result.transcript,
          hook: result.hook,
          durationSec: result.durationSec,
        },
        false,
        extraVideoRefs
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
        folder_name: z
          .string()
          .optional()
          .describe("Folder name or nested path (e.g. 'Winning Ads / Hooks')"),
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
      let folderPath = folder?.name || undefined;
      if (folder) {
        const enriched = await loadEnrichedFolders(baseOrigin);
        folderPath =
          getFolderPath(enriched, folder.id)
            .map((b) => b.name)
            .join(" / ") || folder.name;
      }

      const importMd = [
        `[UI rendered: ${serialized.length} imported creative card(s) are displayed directly to the user.]`,
        `## Imported Creative Link (${serialized.length} item${serialized.length === 1 ? "" : "s"})`,
        `- **Source URL:** ${args.url} | **Mode:** ${imported.scrapedLive ? "Live scrape" : "Link fallback"} | **Saved to Supabase:** ${savedToSupabase ? "Yes" : "No"}${folder ? ` | **Folder:** ${folderPath} (\`${folder.id}\`)` : ""}`,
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
        folder: folder ? { id: folder.id, name: folder.name, path: folderPath } : null,
      });
    }
  );

  // =========================================================================
  // 19. ai_analyze_ad
  // =========================================================================
  registerAppTool(
    server,
    "ai_analyze_ad",
    {
      title: "AI Creative Analysis",
      description:
        "Runs multimodal Gemini AI creative analysis on a single ad by ad_id or Meta external_ad_id: returns format, funnel stage, awareness level, scene description, 6 psychological trigger scores (0-100), persona, hook type, and 3 actionable takeaways — rendered as an interactive Flake ad inspector card.",
      inputSchema: {
        ad_id: z
          .string()
          .min(1)
          .describe("Internal ad ID or Meta Ad Library external_ad_id"),
        force: z
          .boolean()
          .optional()
          .describe("Re-run Gemini analysis even if a cached analysis already exists"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: { ui: { resourceUri: FLAKE_UI_RESOURCE_URI } },
    },
    async ({ ad_id, force }) => {
      const ad = await loadAdByIdOrExternalId(ad_id);
      if (!ad) {
        return errorViewResult(`Annonce ikke fundet for ID "${ad_id}".`, "ai_analyze_ad");
      }

      const result = await enrichAndPersistAd(ad, { force: Boolean(force) });

      if (!result.ok || !result.analysis) {
        const msg =
          result.message ||
          "Tilføj GEMINI_API_KEY i miljøvariablerne for at køre live AI-analyse.";
        const adDetail = await buildMcpAdDetail(ad, baseOrigin);
        const fallbackMd = [
          `[UI: Ad inspector card rendered for ${ad.brand_name} (\`${ad.id}\`)]`,
          `## AI Creative Analysis — ${ad.brand_name} (\`${ad.id}\`)`,
          `Live AI analysis unavailable: ${msg}`,
          formatAdDetailMarkdown(adDetail),
        ].join("\n\n");

        return appViewResult(fallbackMd, {
          view: "ad_detail",
          app_url: baseOrigin,
          ad: adDetail,
          focus_section: "analysis",
          analysis_notice: msg,
        });
      }

      if (!result.cached) {
        invalidateMcpCache();
      }

      const a = result.analysis;
      const enrichedAd: Ad = { ...ad, ai_analysis: a };
      const adDetail = await buildMcpAdDetail(enrichedAd, baseOrigin);
      const taxonomy = [
        a.creative_format || a.content_style || null,
        a.funnel_stage || null,
        a.awareness_level || null,
        a.is_ai_generated === "yes" ? "AI-generated" : null,
      ]
        .filter(Boolean)
        .join(" · ");

      const md = [
        `[UI: Interactive AI analysis & ad card rendered for ${ad.brand_name} (\`${ad.id}\`)]`,
        `## AI Creative Analysis — ${ad.brand_name} (\`${ad.id}\`)`,
        `- **Model:** ${a.model}${result.cached ? " (cached)" : " (live)"}${taxonomy ? ` · **Classification:** ${taxonomy}` : ""} · **Hook Type:** ${a.hook_type}`,
        `- **6-Axis Scores (0–100):** Curiosity **${a.scores.curiosity}** · Empowerment **${a.scores.empowerment}** · Achievement **${a.scores.achievement}** · Fear **${a.scores.fear}** · Urgency **${a.scores.urgency}** · Nurturance **${a.scores.nurturance}**`,
        `- **Creative Target:** ${a.creative_target}`,
        `- **Persona:** ${a.persona.gender}, Age ${a.persona.age_range} — ${a.persona.summary}`,
        a.scene_description ? `- **Scene:** ${a.scene_description}` : null,
        `- **Visual Hook:** ${a.visual_hook}`,
        `- **Semantic Summary:** ${a.semantic_summary}`,
        `### Key Takeaways\n${a.key_takeaways.map((t, i) => `${i + 1}. ${t}`).join("\n")}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      return appViewResult(md, {
        view: "ad_detail",
        app_url: baseOrigin,
        ad: adDetail,
        focus_section: "analysis",
      });
    }
  );

  // =========================================================================
  // BUILT-IN MCP SKILL RESOURCES (2) + DATA RESOURCES (2) + UI RESOURCE (1) = 5
  // =========================================================================
  server.registerResource(
    "skill-playbook",
    "flake://skills/playbook",
    {
      title: "Flake MCP Skill & Playbook",
      description:
        "Concise guide on choosing the right Flake tool, token-efficient small-batch research, and creative intelligence workflows.",
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: FLAKE_SKILL_PLAYBOOK_MD,
        },
      ],
    })
  );

  server.registerResource(
    "skill-creative-research",
    "flake://skills/creative-research",
    {
      title: "Flake Creative Research & Hook Framework",
      description:
        "Performance marketing framework for spotting scaled winning ads, extracting 0–3s hooks, auditing dedicated LPs, and writing shoot-ready briefs.",
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: FLAKE_SKILL_CREATIVE_RESEARCH_MD,
        },
      ],
    })
  );

  server.registerResource(
    "catalog-summary",
    "flake://catalog/summary",
    {
      title: "Flake Catalog Summary",
      description: "Live overview of tracked shops, ad counts, and connectors in Flake.",
      mimeType: "application/json",
    },
    async (uri) => {
      const [brands, stats, velocities] = await Promise.all([
        loadAllBrands(),
        loadCatalogStats("ALL", baseOrigin),
        loadBrandVelocities(),
      ]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                app_url: baseOrigin,
                shops_count: stats.shops_total,
                unique_ads_count: stats.unique_ads_total,
                folders_count: stats.folders_total,
                by_format: stats.by_format,
                shops: brands
                  .slice(0, 15)
                  .map((b) => serializeBrandSummary(b, baseOrigin, velocities.get(b.id))),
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
      const folders = await loadEnrichedFolders(baseOrigin);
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
  // BUILT-IN MCP PROMPTS / WORKFLOW SKILLS (6)
  // =========================================================================
  server.registerPrompt(
    "find-winning-ads",
    {
      title: "Find Winning Ads",
      description:
        "Pulls a small, ranked batch of top-performing Meta ads for a brand, keyword, or market and explains why they scale.",
      argsSchema: {
        brand: z.string().optional().describe("Optional brand name or domain (e.g. 'Bloon Paris')"),
        query: z.string().optional().describe("Optional keyword, product, or angle"),
        market: z.enum(["ALL", "DK", "US"]).optional().describe("Market filter (ALL, DK, or US)"),
        limit: z.string().optional().describe("Number of ads to return (default 8, max 15)"),
      },
    },
    ({ brand, query, market, limit }) => {
      const n = Math.min(15, Math.max(1, Number(limit) || 8));
      const scope = [
        brand ? `brand: "${brand}"` : null,
        query ? `query: "${query}"` : null,
        market ? `market: "${market}"` : null,
      ]
        .filter(Boolean)
        .join(", ");
      const toolCall = query
        ? `\`search_ads({ ${[
            brand ? `brand: "${brand}"` : null,
            `query: "${query}"`,
            market ? `market: "${market}"` : null,
            `sort_by: "top"`,
            `limit: ${n}`,
          ]
            .filter(Boolean)
            .join(", ")} })\``
        : `\`get_winning_ads_leaderboard({ ${[
            brand ? `brand: "${brand}"` : null,
            market ? `market: "${market}"` : null,
            `limit: ${n}`,
          ]
            .filter(Boolean)
            .join(", ")} })\``;

      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Find the top ${n} winning Meta ads in Flake${scope ? ` (${scope})` : ""}:
1. Make ONE focused call to ${toolCall}. Do not pre-call \`list_shops\`.
2. Since compact playable ad cards are rendered directly for me, give a sharp, concise breakdown of:
   - The strongest scaling winners (longest runtime, variant count, EU reach / spend)
   - Recurring 0–3s hooks, creative formats, and landing page patterns
   - 3 concrete angles worth testing next (cite exact \`ad_id\`s if I should deep-dive any with \`get_ad_details\`).`,
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    "spy-competitor",
    {
      title: "Spy on Competitor",
      description:
        "Runs a fast, focused DTC competitor teardown: revenue/AOV, tech stack, offer levers, scaling ads, and landing page funnels.",
      argsSchema: {
        brand: z.string().describe("Competitor brand name or domain tracked in Flake"),
      },
    },
    ({ brand }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Run a focused competitor teardown on "${brand}" using Flake MCP:
1. Call \`get_shop_intelligence({ brand: "${brand}" })\` ONCE to retrieve their traffic, estimated monthly revenue/AOV, Trustpilot, tech stack, offer strategy, funnels, and top ads.
2. Only if they have minimal hook data in step 1, call \`get_shop_hooks_and_funnels({ brand: "${brand}", limit: 8 })\`.
3. Deliver a concise strategist teardown covering: (a) Scale & Revenue Signal, (b) Tech & Funnel Architecture, (c) Core Offer Stack & Claims, (d) Winning Creative Patterns, and (e) 3 Exploitable Gaps.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "hook-research",
    {
      title: "Hook & Funnel Research",
      description:
        "Mines proven 0–3s spoken video hooks and dedicated landing pages across a brand, market, or topic.",
      argsSchema: {
        brand: z.string().optional().describe("Optional brand name or domain"),
        market: z.enum(["ALL", "DK", "US"]).optional().describe("Optional market (ALL, DK, US)"),
        topic: z.string().optional().describe("Optional product, angle, or keyword"),
      },
    },
    ({ brand, market = "ALL", topic }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Research the highest-performing 0–3s video hooks in Flake (${[
              brand ? `brand: "${brand}"` : null,
              `market: "${market}"`,
              topic ? `topic: "${topic}"` : null,
            ]
              .filter(Boolean)
              .join(", ")}):
1. Call \`get_shop_hooks_and_funnels({ ${[
              brand ? `brand: "${brand}"` : null,
              !brand ? `market: "${market}"` : null,
              `limit: 8`,
            ]
              .filter(Boolean)
              .join(", ")} })\`${
              topic
                ? ` and \`search_ads({ query: "${topic}", ${brand ? `brand: "${brand}", ` : ""}market: "${market}", media_type: "video", scaled_only: true, sort_by: "top", limit: 8 })\``
                : ""
            }.
2. Group the proven hooks by pattern (pain-point, curiosity, before/after, social proof, offer) and note which dedicated landing pages they feed into.
3. Write 8 shoot-ready 0–3s spoken + visual hook variations we can test immediately.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "creative-brief",
    {
      title: "Build Creative Brief",
      description:
        "Turns a competitor's winning ads, 0–3s hooks, and landing page funnel into a shoot-ready creative brief & script outline.",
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
            text: `Build a shoot-ready performance creative brief modeled on "${brand}" using progressive disclosure:
1. Call \`get_shop_intelligence({ brand: "${brand}" })\` and \`get_shop_hooks_and_funnels({ brand: "${brand}", limit: 8 })\`.
2. Call \`get_ad_details\` ONLY on their #1 or #2 top-ranked video ad (plus \`audit_landing_page\` on their primary dedicated LP if one exists).
3. Synthesize a crisp Creative Brief with:
   - **Winning Offer Stack** & positioning angle
   - **5 Testable 0–3s Hooks** (spoken line + visual shot)
   - **30-Second Script Blueprint** (Hook → Problem/Mechanism → Proof/Demo → Offer/CTA)
   - **Landing Page Message Match** recommendations.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "compare-brands",
    {
      title: "Compare Brands",
      description:
        "Benchmarks 2–5 e-commerce brands side by side on active ads, velocity, revenue, tech overlap, and offer strategy.",
      argsSchema: {
        brands: z
          .string()
          .describe("Comma-separated list of 2–5 brand names or domains (e.g. 'Bloon Paris, Mellow')"),
      },
    },
    ({ brands }) => {
      const parsed = brands
        .split(",")
        .map((b) => b.trim())
        .filter(Boolean)
        .slice(0, 5);
      const jsonList = JSON.stringify(parsed.length >= 2 ? parsed : [brands]);
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Benchmark these brands side by side in Flake: ${brands}.
1. Call \`compare_shops({ brands: ${jsonList} })\` ONCE.
2. Summarize the key strategic differences concisely: who is scaling fastest, estimated revenue/AOV leaders, shared vs unique Shopify apps/pixels, offer-stack contrast, and the top opportunity to differentiate.`,
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    "save-to-swipefile",
    {
      title: "Curate & Save to Swipe-File",
      description:
        "Finds the top winning ads for a brand or keyword and saves the best picks into a Flake swipe-file folder with strategist notes.",
      argsSchema: {
        folder_name: z.string().describe("Target swipe-file folder name"),
        query_or_brand: z.string().describe("Brand name, domain, or search keyword"),
      },
    },
    ({ folder_name, query_or_brand }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Curate top creatives for "${query_or_brand}" into the Flake folder "${folder_name}":
1. Call \`search_ads({ brand: "${query_or_brand}", sort_by: "top", limit: 8 })\` (if 0 brand hits, retry once with \`query: "${query_or_brand}", sort_by: "top", limit: 8\`).
2. Call \`list_folders({})\` to check if "${folder_name}" exists — if not, create it with \`manage_folder({ action: "create", name: "${folder_name}" })\`.
3. Pick the top 3–5 strongest scaling winners and save each via \`save_ad_to_folder({ action: "add", ad_id, folder_name: "${folder_name}", user_notes: "<1-line hook/angle takeaway>" })\`.
4. Return a short summary of the saved ads and why each earned a spot in "${folder_name}".`,
          },
        },
      ],
    })
  );

  return server;
}
