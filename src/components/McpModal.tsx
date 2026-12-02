"use client";

import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Check, Copy, Globe, Sparkles, Terminal, X } from "lucide-react";

interface McpModalProps {
  open: boolean;
  onClose: () => void;
  mcpConfigured: boolean;
}

type ClientTab = "cursor" | "claude" | "chatgpt" | "curl";

const BUILTIN_PROMPTS = [
  "find-winning-ads",
  "spy-competitor",
  "hook-research",
  "creative-brief",
  "compare-brands",
  "save-to-swipefile",
];

const READ_TOOLS = [
  { name: "open_flake_workspace", desc: "Åbn hele Flake UI-workspace direkte i Claude/Antigravity" },
  { name: "get_catalog_overview", desc: "Samlet overblik: shops, annonce-antal, formater & mapper" },
  { name: "list_shops", desc: "Filtrer & sorter shops på marked, pixels, apps og trafik" },
  { name: "get_shop_intelligence", desc: "Fuld shop-analyse: omsætning, AOV, produkter, offers & top ads" },
  { name: "search_ads", desc: "Søg & filtrer i alle annoncer (format, reach, målgruppe, LP)" },
  { name: "get_winning_ads_leaderboard", desc: "Top-rangeret leaderboard over vinder-ads & skalerede varianter" },
  { name: "get_ad_details", desc: "Komplet ad-inspektion: video, transskription, spend & rank" },
  { name: "get_shop_hooks_and_funnels", desc: "Udtræk 0-3s video-hooks, dedikerede LP'er & skjulte funnels" },
  { name: "compare_shops", desc: "Side-by-side benchmark af 2-5 shops inkl. tech-overlap" },
  { name: "list_folders", desc: "Alle swipe-file mapper med antal gemte kreativer & previews" },
  { name: "get_folder_ads", desc: "Hent alle annoncer og videoer i en specifik mappe" },
];

const WRITE_TOOLS = [
  { name: "manage_folder", desc: "Opret, omdøb eller slet swipe-file mapper" },
  { name: "save_ad_to_folder", desc: "Gem eller fjern annoncer fra mapper + noter" },
  { name: "update_ad_notes", desc: "Opdater noter, tags og favorit-status på annoncer" },
  { name: "audit_landing_page", desc: "Live LP-audit med konverteringssignaler & Firecrawl bypass" },
  { name: "transcribe_ad_video", desc: "Transskriber video-annoncer + 0-3s spoken hook (caches i DB)" },
  { name: "scout_brand", desc: "Live-scout nyt brand/domæne og gem evt. direkte i Supabase" },
  { name: "import_ad_link", desc: "Importer Instagram Reel, TikTok eller Meta Ad-link til swipe-file" },
];

const noopSubscribe = () => () => {};

export function McpModal({ open, onClose, mcpConfigured }: McpModalProps) {
  const origin = useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => "https://app.tryflake.com"
  );
  const [activeTab, setActiveTab] = useState<ClientTab>("cursor");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const mcpUrl = `${origin}/mcp`;
  const skillUrl = `${origin}/mcp/skill.md`;
  const isVercelDefault = origin.includes("vercel.app") || origin.includes("localhost");

  const snippets = useMemo<Record<ClientTab, { label: string; hint: string; code: string }>>(
    () => ({
      cursor: {
        label: "Antigravity / Cursor",
        hint: "Indsæt i din mcp_config.json eller .cursor/mcp.json",
        code: JSON.stringify(
          {
            mcpServers: {
              flake: {
                url: mcpUrl,
                headers: {
                  Authorization: "Bearer YOUR_FLAKE_MCP_API_KEY",
                },
              },
            },
          },
          null,
          2
        ),
      },
      claude: {
        label: "Claude Desktop",
        hint: "Bruger mcp-remote bridge i claude_desktop_config.json",
        code: JSON.stringify(
          {
            mcpServers: {
              flake: {
                command: "npx",
                args: [
                  "-y",
                  "mcp-remote",
                  mcpUrl,
                  "--header",
                  "Authorization:Bearer YOUR_FLAKE_MCP_API_KEY",
                ],
              },
            },
          },
          null,
          2
        ),
      },
      chatgpt: {
        label: "Gemini / ChatGPT / Claude.ai",
        hint: "Bruger standard OAuth 2.1 + PKCE — indsæt blot MCP-URL og godkend med din nøgle",
        code: `1. Indsæt Server URL: ${mcpUrl}\n2. Vælg OAuth (standard-OAuth opdages automatisk via .well-known)\n3. Godkend i Flake-vinduet med din FLAKE_MCP_API_KEY`,
      },
      curl: {
        label: "cURL test",
        hint: "Test direkte mod endpointet fra terminalen",
        code: `curl -X POST "${mcpUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -H "Authorization: Bearer YOUR_FLAKE_MCP_API_KEY" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
      },
    }),
    [mcpUrl]
  );

  if (!open) return null;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeSnippet = snippets[activeTab];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="flake-mcp-modal-title"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white text-[#0F172A] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#ECEFF5] px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E6E9F0] bg-[#F8FAFC] text-[#0F172A]">
              <Terminal className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="flake-mcp-modal-title"
                  className="font-display text-[15px] font-semibold tracking-[-0.01em] text-[#0F172A]"
                >
                  Flake MCP Server
                </h2>
                <span className="inline-flex items-center rounded-md border border-[#E2E6EF] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                  {mcpConfigured ? "API-key aktiv" : "Mangler nøgle"}
                </span>
              </div>
              <p className="mt-0.5 text-[12.5px] text-[#64748B]">
                18 tools, 6 indbyggede skills &amp; MCP Apps UI direkte i Claude, ChatGPT &amp; Antigravity.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Luk MCP modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[#64748B] transition-colors hover:border-[#E6E9F0] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
          {/* Endpoint Box */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                Streamable HTTP Endpoint
              </span>
              <span className="text-[11px] text-[#64748B]">OAuth 2.1 + Bearer</span>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-[#E6E9F0] bg-[#F8FAFC] px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-[#0F172A]">
                {mcpUrl}
              </code>
              <button
                type="button"
                onClick={() => copyText("endpoint", mcpUrl)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#E2E6EF] bg-white px-2.5 py-1 text-[12px] font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9]"
              >
                {copiedId === "endpoint" ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Kopieret
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Kopier
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Flake MCP Skill & Built-in Prompts */}
          <div className="rounded-xl border border-[#E6E9F0] bg-[#F8FAFC] p-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#475569]">
                <Sparkles className="h-3.5 w-3.5 text-[#0027eb]" />
                Flake MCP Skill &amp; Claude Prompts
              </span>
              <span className="text-[11px] font-medium text-[#64748B]">
                6 indbyggede slash-prompts
              </span>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-[#E2E6EF] bg-white px-2.5 py-1.5">
              <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-[#0F172A]">
                {skillUrl}
              </code>
              <button
                type="button"
                onClick={() => copyText("skill", skillUrl)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#E2E6EF] bg-[#F8FAFC] px-2 py-1 text-[11.5px] font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9]"
              >
                {copiedId === "skill" ? (
                  <>
                    <Check className="h-3 w-3" />
                    Kopieret
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Kopier SKILL.md
                  </>
                )}
              </button>
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-[#64748B]">
              Tilgængelig automatisk via MCP i Claude (<code className="font-mono text-[11px] text-[#475569]">flake://skills/playbook</code>) — eller indsæt URL&apos;en i Claude Projects, Claude Code &amp; Antigravity:
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {BUILTIN_PROMPTS.map((promptName) => (
                <code
                  key={promptName}
                  className="rounded-md border border-[#E2E6EF] bg-white px-2 py-0.5 font-mono text-[11px] text-[#334155]"
                >
                  /{promptName}
                </code>
              ))}
            </div>
          </div>

          {/* Client Snippets */}
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {(Object.keys(snippets) as ClientTab[]).map((tab) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                      active
                        ? "bg-[#0027eb] text-white"
                        : "border border-[#E6E9F0] bg-white text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                    }`}
                  >
                    {snippets[tab].label}
                  </button>
                );
              })}
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E6E9F0] bg-[#0B0E17] text-[#E2E8F0]">
              <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2">
                <span className="text-[11.5px] text-white/60">{activeSnippet.hint}</span>
                <button
                  type="button"
                  onClick={() => copyText(`snippet-${activeTab}`, activeSnippet.code)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-white/10"
                >
                  {copiedId === `snippet-${activeTab}` ? (
                    <>
                      <Check className="h-3 w-3" />
                      Kopieret
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Kopier config
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto p-3.5 font-mono text-[11.5px] leading-relaxed text-[#E2E8F0]">
                {activeSnippet.code}
              </pre>
            </div>
          </div>

          {/* Domain Separation Info */}
          <div className="flex items-start gap-2.5 rounded-xl border border-[#E6E9F0] bg-[#F8FAFC] px-3.5 py-2.5">
            <Globe className="mt-0.5 h-4 w-4 shrink-0 text-[#475569]" />
            <p className="text-[12px] leading-relaxed text-[#475569]">
              <span className="font-semibold text-[#0F172A]">Domæne-opsætning:</span>{" "}
              {isVercelDefault
                ? "Når du tilkøber dit domæne, peger du app.<domain> på Vercel (inkl. app.<domain>/mcp) og reserverer rod-domænet (<domain>) til Framer landing page."
                : "Flake-appen og MCP-serveren kører på dette app-subdomæne, mens rod-domænet er reserveret til din Framer landing page."}
            </p>
          </div>

          {/* Tools Reference */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[#E6E9F0] p-3.5">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                Read & Intelligence ({READ_TOOLS.length})
              </p>
              <ul className="space-y-2">
                {READ_TOOLS.map((t) => (
                  <li key={t.name} className="text-[12px]">
                    <code className="font-mono text-[11.5px] font-semibold text-[#0F172A]">
                      {t.name}
                    </code>
                    <p className="text-[11.5px] text-[#64748B]">{t.desc}</p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-[#E6E9F0] p-3.5">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                Actions & Workspace ({WRITE_TOOLS.length})
              </p>
              <ul className="space-y-2">
                {WRITE_TOOLS.map((t) => (
                  <li key={t.name} className="text-[12px]">
                    <code className="font-mono text-[11.5px] font-semibold text-[#0F172A]">
                      {t.name}
                    </code>
                    <p className="text-[11.5px] text-[#64748B]">{t.desc}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
