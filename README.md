# Flake — E-commerce Shops & Meta Ad Intelligence

E-commerce shops & Meta Ad Library intelligence PWA + MCP Server bygget 100% serverless med **Next.js 16 (App Router) + Tailwind CSS v4 + Supabase** — designet i Flake's Obsidian & Electric Cobalt (`#0027eb`) brandsystem med Geist typografi.

## URLs
- **App & PWA:** `https://app.tryflake.com`
- **MCP Server (OAuth 2.1 + Bearer):** `https://app.tryflake.com/mcp`
- **Landing Page (Framer):** `https://tryflake.com`

## Stack
- **Shops & Meta Ad Library:** Live scraping via **ScrapeCreators API** + **Apify** + 5-lags Shopify Pixel/App-detektion (Web Pixels JSON, `asyncLoad`, Trekkie CAPI, HTML-signaturer & Elevar S2S) + `/api/tech-logo` logo-fetcher.
- **Ad & Landing Page Intelligence:** Brand-relativ Ad Ranking, EU Reach & DKK spend-estimater, automatisk hook-, offer- og social-proof-analyse ([`src/lib/ad-analyzer.ts`](src/lib/ad-analyzer.ts)) + live Landing Page & Conversion Inspector ([`/api/analyze`](src/app/api/analyze/route.ts)).
- **MCP Server:** 15 Read+Write tools, 2 resources og 2 prompts med **OAuth 2.1 + PKCE** (Gemini, ChatGPT, Claude.ai) og **Bearer API-key** (Antigravity, Cursor) på `/mcp` og `/api/mcp`.
- **Database & Storage:** **Supabase Postgres** + **Cloudflare R2** permanent medie- og screenshot-lagring.
- **UI & Mobil PWA:** Geist typografi, Electric Cobalt `#0027eb`, monokrome Lucide-ikoner og flydende iOS **Liquid Glass** mobil-menubar (`Shops` · `Ads` · `Folders`).
