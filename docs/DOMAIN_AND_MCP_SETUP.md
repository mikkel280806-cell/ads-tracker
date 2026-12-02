# Flake — Domæne (`app.tryflake.com` + Framer) & MCP Server Guide

Dette dokument beskriver adskillelsen mellem **Flake-appen + MCP-serveren** på `app.tryflake.com` (hostet på Vercel under projektet `mikkel7/flake`) og din **landing page** på `tryflake.com` / `www.tryflake.com` (bygget i Framer).

---

## 1. Arkitektur

| Hostname | Hvad kører her? | Hosting / DNS |
| --- | --- | --- |
| `tryflake.com` & `www.tryflake.com` | Marketing landing page | **Framer** (A-records / CNAME fra Framer) |
| `app.tryflake.com` | Flake Web App + PWA (`main`) | **Vercel** (`mikkel7/flake`) |
| `app.tryflake.com/mcp` | Flake MCP Server (Streamable HTTP) | **Vercel** (samme projekt, `/api/mcp` alias) |
| `app.tryflake.com/mcp/skill.md` | Installerbart Flake MCP `SKILL.md` playbook (`text/markdown`) | **Vercel** |
| `mcp.tryflake.com` *(valgfri)* | Dedikeret MCP-subdomæne (rewrites til `/api/mcp`) | **Vercel** |

---

## 2. GoDaddy DNS for `app.tryflake.com` (Vercel)

`app.tryflake.com` er allerede koblet på Vercel (`mikkel7/flake`) med `NEXT_PUBLIC_APP_URL=https://app.tryflake.com` og `NEXT_PUBLIC_MARKETING_URL=https://tryflake.com`.

Opret denne CNAME-record i **GoDaddy → `tryflake.com` → DNS**:

| Type | Name | Value / Target |
| --- | --- | --- |
| `CNAME` | `app` | `3ffc4a021c738ef7.vercel-dns-017.com` |

---

## 3. Framer Landing Page på `tryflake.com`

Når du laver landing pagen i Framer:

1. Åbn dit Framer-projekt → **Site Settings → Domains → Custom Domain**.
2. Indtast **`tryflake.com`** (og `www.tryflake.com`).
3. Tilføj **kun** de DNS-records Framer viser for `@` og `www` i GoDaddy.
4. **Rør ikke `app`-CNAME'en!** Så kører `tryflake.com` i Framer og `app.tryflake.com` på Vercel uden konflikter.
5. Link alle **"Log in" / "Open App"** knapper i Framer til `https://app.tryflake.com`.

---

## 4. Tilslutning til Flake MCP Server

- **Endpoint:** `https://app.tryflake.com/mcp`
- **Autentificering:** Understøtter både **OAuth 2.1 + PKCE** (RFC 9728 / RFC 8414 / RFC 7591 — krævet af **Gemini**, **ChatGPT** & **Claude.ai**) og direkte `Authorization: Bearer <FLAKE_MCP_API_KEY>` (til **Cursor** / **Antigravity**).

### Gemini / ChatGPT / Claude.ai (Standard OAuth 2.1)

1. Indsæt server-URL'en: `https://app.tryflake.com/mcp`.
2. Klienten opdager automatisk OAuth-metadata via `/.well-known/oauth-protected-resource` og `/.well-known/oauth-authorization-server`.
3. På Flake OAuth-skærmen indtaster du din `FLAKE_MCP_API_KEY` og klikker **Godkend & forbind**.

### Antigravity / Cursor (`mcp_config.json` / `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "flake": {
      "url": "https://app.tryflake.com/mcp",
      "headers": {
        "Authorization": "Bearer <FLAKE_MCP_API_KEY>"
      }
    }
  }
}
```

### Tilgængelige MCP Tools, Skills & Indekseret Søgning (v2.1.0)

Flake MCP Server v2.1.0 implementerer **MCP Apps (SEP-1865)** via UI-ressourcen `ui://flake/app.html` (`text/html;profile=mcp-app`), **Postgres-indekseret fuldtekstsøgning & brand-velocity RPC'er** (hurtige, token-slanke LLM-svar med small-batch defaults i stedet for fulde tabel-scans) samt en SSRF-sikret `/api/media-proxy` rute.

- **Installerbart `SKILL.md` endpoint:** `https://app.tryflake.com/mcp/skill.md` (kanonisk kilde i `docs/flake-mcp-skill/SKILL.md` til Claude Projects, Claude Code og Antigravity)
- **Read & Intelligence (11):** `open_flake_workspace`, `get_catalog_overview`, `list_shops`, `get_shop_intelligence`, `search_ads`, `get_winning_ads_leaderboard`, `get_ad_details`, `get_shop_hooks_and_funnels`, `compare_shops`, `list_folders`, `get_folder_ads`
- **Actions & Workspace (7):** `manage_folder`, `save_ad_to_folder`, `update_ad_notes`, `audit_landing_page`, `transcribe_ad_video`, `scout_brand`, `import_ad_link`
- **Resources (5):** `ui://flake/app.html`, `flake://skills/playbook`, `flake://skills/creative-research`, `flake://catalog/summary`, `flake://folders`
- **Indbyggede MCP Skills / Prompts (6):** `find-winning-ads`, `spy-competitor`, `hook-research`, `creative-brief`, `compare-brands`, `save-to-swipefile`
