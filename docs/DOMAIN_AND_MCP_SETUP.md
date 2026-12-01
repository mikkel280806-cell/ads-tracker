# Flake — Domæne (`app.<domain>` + Framer) & MCP Server Guide

Dette dokument beskriver den rene adskillelse mellem **Flake-appen + MCP-serveren** på `app.<domain>` (hostet på Vercel) og din kommende **landing page** på `<domain>` / `www.<domain>` (bygget i Framer).

---

## 1. Arkitektur når du har købt dit domæne

| Hostname | Hvad kører her? | Hosting / DNS |
| --- | --- | --- |
| `<domain>` & `www.<domain>` | Marketing landing page | **Framer** (A-records / CNAME fra Framer) |
| `app.<domain>` | Flake Web App + PWA (`main`) | **Vercel** (`mikkel7/ads-tracker`) |
| `app.<domain>/mcp` | Flake MCP Server (Streamable HTTP) | **Vercel** (samme projekt, `/api/mcp` alias) |
| `mcp.<domain>` *(valgfri)* | Dedikeret MCP-subdomæne (rewrites til `/api/mcp`) | **Vercel** (`CNAME mcp -> cname.vercel-dns.com`) |

---

## 2. Opsætning af `app.<domain>` på Vercel (2 minutter)

1. Gå til **Vercel → `mikkel7/ads-tracker` → Settings → Domains**.
2. Tilføj **`app.<domain>`** (fx `app.useflake.com`).
3. Hos din domæne-udbyder (Cloudflare, Namecheap, Simply, Porkbun osv.), opret følgende DNS-record:
   - **Type:** `CNAME`
   - **Name:** `app`
   - **Target:** værdien Vercel viser dig (typisk `cname.vercel-dns.com` eller den projektspecifikke CNAME).
   - *(Hvis du bruger Cloudflare DNS: sæt proxy til **DNS only** (grå sky) eller Full Strict SSL).*
4. Gå til **Vercel → Settings → Environment Variables** og sæt:
   - `NEXT_PUBLIC_APP_URL=https://app.<domain>`
   - `NEXT_PUBLIC_MARKETING_URL=https://<domain>`
   - `REDIRECT_APEX_TO_APP=false` *(sæt kun til `true`, hvis du midlertidigt peger rod-domænet på Vercel før Framer er klar)*
5. Klik **Redeploy** på seneste production deployment, så `metadataBase` og MCP discovery-URL opdateres til `https://app.<domain>`.

---

## 3. Opsætning af Framer Landing Page på rod-domænet (`<domain>`)

Når du senere bygger landing pagen i Framer:

1. Åbn dit Framer-projekt → **Site Settings → Domains → Custom Domain**.
2. Indtast **`<domain>`** (og `www.<domain>`).
3. Hos din domæne-udbyder tilføjer du **kun** de records Framer beder om for `@` (rod) og `www` (typisk Framers 2 `A`-records for `@` og `CNAME` for `www`).
4. **Rør ikke `app`-CNAME'en!** Så lever `<domain>` i Framer og `app.<domain>` på Vercel helt uden konflikter.
5. I Framer sætter du alle **"Log in" / "Open App" / "Start tracking"** knapper til at linke til `https://app.<domain>`.

---

## 4. Tilslutning til Flake MCP Server

- **Live Endpoint nu:** `https://ads-tracker-blue.vercel.app/mcp`
- **Fremtidigt Endpoint:** `https://app.<domain>/mcp`
- **Autentificering:** Understøtter både **OAuth 2.1 + PKCE** (RFC 9728 / RFC 8414 / RFC 7591 — krævet af **Gemini**, **ChatGPT** & **Claude.ai**) og direkte `Authorization: Bearer <FLAKE_MCP_API_KEY>` (til **Cursor** / **Antigravity**).

### Gemini / ChatGPT / Claude.ai (Standard OAuth 2.1)

1. Indsæt server-URL'en (`https://ads-tracker-blue.vercel.app/mcp` eller `https://app.<domain>/mcp`).
2. Klienten opdager automatisk OAuth-metadata via `/.well-known/oauth-protected-resource` og `/.well-known/oauth-authorization-server`.
3. På Flake OAuth-skærmen indtaster du din `FLAKE_MCP_API_KEY` og klikker **Godkend & forbind**.

### Antigravity / Cursor (`mcp_config.json` / `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "flake": {
      "url": "https://app.<domain>/mcp",
      "headers": {
        "Authorization": "Bearer <FLAKE_MCP_API_KEY>"
      }
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "flake": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://app.<domain>/mcp",
        "--header",
        "Authorization:Bearer <FLAKE_MCP_API_KEY>"
      ]
    }
  }
}
```

### Tilgængelige MCP Tools (15 stk.)

- **Read & Intelligence (9):** `get_catalog_overview`, `list_shops`, `get_shop_intelligence`, `search_ads`, `get_ad_details`, `get_shop_hooks_and_funnels`, `compare_shops`, `list_folders`, `get_folder_ads`
- **Actions & Workspace (6):** `manage_folder`, `save_ad_to_folder`, `update_ad_notes`, `audit_landing_page`, `transcribe_ad_video`, `scout_brand`
- **Resources (2):** `flake://catalog/summary`, `flake://folders`
- **Prompts (2):** `creative-brief-from-competitor`, `winning-hooks-research`
