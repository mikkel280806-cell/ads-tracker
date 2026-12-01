# Flake — Domæne (`app.tryflake.com` + Framer) & MCP Server Guide

Dette dokument beskriver adskillelsen mellem **Flake-appen + MCP-serveren** på `app.tryflake.com` (hostet på Vercel under projektet `mikkel7/flake`) og din **landing page** på `tryflake.com` / `www.tryflake.com` (bygget i Framer).

---

## 1. Arkitektur

| Hostname | Hvad kører her? | Hosting / DNS |
| --- | --- | --- |
| `tryflake.com` & `www.tryflake.com` | Marketing landing page | **Framer** (A-records / CNAME fra Framer) |
| `app.tryflake.com` | Flake Web App + PWA (`main`) | **Vercel** (`mikkel7/flake`) |
| `app.tryflake.com/mcp` | Flake MCP Server (Streamable HTTP) | **Vercel** (samme projekt, `/api/mcp` alias) |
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

### Tilgængelige MCP Tools (15 stk.)

- **Read & Intelligence (9):** `get_catalog_overview`, `list_shops`, `get_shop_intelligence`, `search_ads`, `get_ad_details`, `get_shop_hooks_and_funnels`, `compare_shops`, `list_folders`, `get_folder_ads`
- **Actions & Workspace (6):** `manage_folder`, `save_ad_to_folder`, `update_ad_notes`, `audit_landing_page`, `transcribe_ad_video`, `scout_brand`
- **Resources (2):** `flake://catalog/summary`, `flake://folders`
- **Prompts (2):** `creative-brief-from-competitor`, `winning-hooks-research`
