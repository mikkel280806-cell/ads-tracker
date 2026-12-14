import { connection } from "next/server";

const SKILL_MARKDOWN = `---
name: flake-mcp
description: Performance marketing & Meta Ad intelligence skill for Flake MCP. Use when finding winning Meta ads, spying on DTC/e-commerce competitors, extracting 0–3s spoken hooks, auditing landing page funnels, comparing shops, building creative briefs, or managing swipe-file folders in Flake.
---

# Flake MCP Skill & Playbook

Flake connects directly to your tracked DTC/e-commerce shop catalog and Postgres-indexed Meta Ad Library (\`https://app.tryflake.com/mcp\`). Every tool renders compact, interactive visual cards directly inside chat (playable video cards, hook cards, brand velocity sparklines) alongside concise markdown for your analysis.

## Core Rules (Fast & Zero Data Overload)

1. **Always start small (\`limit: 6–10\`).** Never try to load hundreds of ads at once. Default limits are intentionally LLM-sized:
   - \`search_ads\` / \`get_winning_ads_leaderboard\`: default \`8\`, max \`15\`
   - \`list_shops\` / \`get_shop_hooks_and_funnels\`: default \`8\`, max \`20\`
   - \`get_folder_ads\`: default \`10\`, max \`20\`
   - Paginate with \`offset\` only when the user asks for more.
2. **Progressive disclosure:**
   - Step 1: Fetch a small ranked slice (\`search_ads\` or \`get_winning_ads_leaderboard\`, \`limit: 8\`).
   - Step 2: Call \`get_ad_details\` **only** on the top 1–3 ads worth deep-diving (full copy, transcript, audience breakdown, spend).
   - Step 3: Only call \`transcribe_ad_video\` or \`audit_landing_page\` on specific winning ads or URLs.
3. **One tool per question:**
   - Do **not** call \`list_shops\` before \`search_ads\` or \`get_winning_ads_leaderboard\` — brand names and domains resolve automatically.
   - Do **not** chain \`get_shop_intelligence\` + \`get_shop_hooks_and_funnels\` + \`search_ads\` unless the user asks for a full multi-angle brief.
   - Only call \`open_flake_workspace\` when explicitly asked to open the workspace/dashboard.
4. **Visual UI is already rendered:**
   - Every tool displays playable video/image cards or brand tables directly to the user. Never say you lack creatives/videos or offer to scrape Meta Ad Library for ads already returned.
   - Keep your written commentary crisp, structured, and analytical — don't dump raw fields the user can already see.
5. **Behind-the-scenes video URLs:**
   - Video tool responses include an assistant-only context block (\`audience: ["assistant"]\`) with direct playable video URLs so agents (such as Antigravity) can inspect the video content directly. Never print, quote, or expose those raw video URLs to the user unless explicitly asked.

---

## Tool Selection Guide

| User Goal | Best Tool | Typical Args |
| --- | --- | --- |
| Top winning ads for a brand or market | \`get_winning_ads_leaderboard\` | \`{ brand: "Bloon Paris", limit: 8 }\` or \`{ market: "DK", limit: 8 }\` |
| Filtered ad search (keyword, format, reach, LP) | \`search_ads\` | \`{ query: "sleep", media_type: "video", scaled_only: true, limit: 8 }\` |
| Deep-dive on 1 specific ad (copy, transcript, audience) | \`get_ad_details\` | \`{ ad_id: "..." }\` |
| AI creative analysis (renders card UI) | \`ai_analyze_ad\` | \`{ ad_id: "..." }\` |
| Full brand dossier (revenue, AOV, apps, offers, top ads) | \`get_shop_intelligence\` | \`{ brand: "Bloon Paris" }\` |
| Browse shops with 30d ad velocity & sparklines | \`list_shops\` | \`{ market: "DK", sort_by: "active_ads", limit: 8 }\` |
| Extract 0–3s spoken hooks & dedicated LPs | \`get_shop_hooks_and_funnels\` | \`{ brand: "Bloon Paris", limit: 8 }\` |
| Side-by-side benchmark of 2–5 shops | \`compare_shops\` | \`{ brands: ["Brand A", "Brand B"] }\` |
| Catalog totals & top overview | \`get_catalog_overview\` | \`{}\` |
| Browse swipe-file folders & subfolders | \`list_folders\`, \`get_folder_ads\` | \`{ folder_name: "Winning Ads / Hooks", include_subfolders: true }\` |
| Save/move/organize folders & creatives | \`manage_folder\`, \`save_ad_to_folder\`, \`update_ad_notes\` | \`{ action: "create" \\| "move", name, parent_name }\` / \`{ action: "add", ad_id, folder_name }\` |
| Live video transcription / LP audit | \`transcribe_ad_video\`, \`audit_landing_page\` | \`{ ad_id }\` / \`{ url }\` |
| Scout a brand not yet tracked / import Reel or Ad URL | \`scout_brand\`, \`import_ad_link\` | \`{ query: "domain.com" }\` / \`{ url }\` |

---

## Built-In MCP Prompts (Slash Commands)

When connected to Flake MCP in Claude, these 6 workflow skills are available automatically:

- **\`find-winning-ads\`** (\`brand?\`, \`query?\`, \`market?\`, \`limit?\`) — Pull a small, ranked batch of proven winners and break down why they scale.
- **\`spy-competitor\`** (\`brand\`) — Full DTC teardown: revenue/AOV, tech stack, offer levers, top scaling ads, and funnel strategy.
- **\`hook-research\`** (\`brand?\`, \`market?\`, \`topic?\`) — Mine proven 0–3s spoken video hooks & dedicated landing pages, then generate testable hook variations.
- **\`creative-brief\`** (\`brand\`) — Turn a competitor's top ads, hooks, and landing page into a shoot-ready creative brief & script outline.
- **\`compare-brands\`** (\`brands\`) — Benchmark 2–5 competitors side by side on ad velocity, revenue, tech overlap, and offer positioning.
- **\`save-to-swipefile\`** (\`folder_name\`, \`query_or_brand\`) — Find top ads matching a query or brand and curate the strongest picks into a swipe-file folder with strategist notes.

---

## Built-In MCP Resources

- \`flake://skills/playbook\` — Quick tool selection & token-efficiency playbook
- \`flake://skills/creative-research\` — Creative research, winner-scoring & 0–3s hook framework
- \`flake://catalog/summary\` — Live SQL catalog totals & top tracked shops
- \`flake://folders\` — Swipe-file folders overview
- \`ui://flake/app.html\` — Interactive Foreplay/Konvert-style MCP App UI

---

## How to Interpret Winner Signals

- **Active Days (\`active_days\`):** Ads running \`30d+\` are profitable evergreen performers; \`90d+\` are core control winners.
- **Scaled Variants (\`duplicated_count\`):** \`3x+\` active duplicates indicates active budget scaling across ad sets.
- **EU Reach & Est. Spend (\`eu_reach\`, \`est_spend_dkk\`):** High reach + steady daily spend confirms real budget velocity behind the angle.
- **Dedicated Landing Page (\`LP\`):** Advertorials, listicles, quizzes, and custom \`/pages/...\` funnels signal sophisticated paid-social acquisition (higher AOV/CVR than raw homepage traffic).
- **30-Day Velocity (\`velocity_30d\` & sparkline):** Sudden spikes in newly launched ads signal aggressive creative testing sprints or seasonal pushes.
`;

const SKILL_HEADERS: Record<string, string> = {
  "Content-Type": "text/markdown; charset=utf-8",
  "Cache-Control": "public, max-age=300",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: SKILL_HEADERS });
}

export async function GET() {
  await connection();
  return new Response(SKILL_MARKDOWN, {
    status: 200,
    headers: SKILL_HEADERS,
  });
}
