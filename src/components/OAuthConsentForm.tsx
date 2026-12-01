"use client";

import React, { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, KeyRound, Lock, ShieldCheck } from "lucide-react";

function resolveClientDisplayName(clientId: string, redirectUri: string): string {
  if (clientId.startsWith("flk_c.")) {
    try {
      const encoded = clientId.slice("flk_c.".length).split(".")[0];
      const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const decoded = JSON.parse(atob(padded)) as { n?: string };
      if (decoded?.n?.trim()) return decoded.n.trim();
    } catch {
      // fall through
    }
  }
  if (redirectUri) {
    try {
      const host = new URL(redirectUri).hostname;
      if (host.includes("google") || host.includes("gemini")) return "Google Gemini";
      if (host.includes("claude") || host.includes("anthropic")) return "Claude";
      if (host.includes("openai") || host.includes("chatgpt")) return "ChatGPT";
      if (host) return host;
    } catch {
      // ignore
    }
  }
  return clientId || "MCP Client";
}

export function OAuthConsentForm() {
  const searchParams = useSearchParams();
  const [apiKey, setApiKey] = useState("");
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clientId = searchParams.get("client_id") || "";
  const redirectUri = searchParams.get("redirect_uri") || "";
  const responseType = searchParams.get("response_type") || "code";
  const codeChallenge = searchParams.get("code_challenge") || "";
  const codeChallengeMethod = searchParams.get("code_challenge_method") || "S256";
  const state = searchParams.get("state") || "";
  const scope = searchParams.get("scope") || "flake:read flake:write";
  const resource = searchParams.get("resource") || "";

  const clientName = useMemo(
    () => resolveClientDisplayName(clientId, redirectUri),
    [clientId, redirectUri]
  );

  const missingParams = !clientId || !redirectUri || !codeChallenge || responseType !== "code";

  const handleDecision = async (decision: "approve" | "deny") => {
    setError(null);
    if (decision === "approve" && !apiKey.trim()) {
      setError("Indtast din Flake MCP API-nøgle for at godkende.");
      return;
    }

    setSubmitting(decision);
    try {
      const res = await fetch("/oauth/authorize/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          client_id: clientId,
          redirect_uri: redirectUri,
          code_challenge: codeChallenge,
          code_challenge_method: codeChallengeMethod,
          state,
          scope,
          resource,
          api_key: apiKey,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        redirectUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.redirectUrl) {
        setError(data.error || "Kunne ikke gennemføre godkendelse.");
        setSubmitting(null);
        return;
      }
      window.location.href = data.redirectUrl;
    } catch {
      setError("Netværksfejl ved godkendelse. Prøv igen.");
      setSubmitting(null);
    }
  };

  return (
    <div className="fixed inset-0 overflow-y-auto bg-[#F7F8FB] px-4 py-8 text-[#0F172A]">
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center">
        <div className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white shadow-xl">
          {/* Header */}
          <div className="border-b border-[#ECEFF5] px-6 py-5">
            <div className="flex items-center justify-between">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icons/flake-wordmark-dark.png"
                alt="Flake"
                className="h-[20px] w-auto select-none"
              />
              <span className="inline-flex items-center gap-1 rounded-md border border-[#E2E6EF] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                <Lock className="h-3 w-3" />
                OAuth 2.1
              </span>
            </div>

            <h1 className="mt-4 font-display text-[18px] font-semibold tracking-[-0.015em] text-[#0F172A]">
              Forbind {clientName} til Flake
            </h1>
            <p className="mt-1 text-[13px] leading-relaxed text-[#64748B]">
              Giv adgang til din Flake MCP Server (15 tools til shops, annoncer, hooks og swipe-file mapper).
            </p>
          </div>

          {/* Body */}
          <div className="space-y-4 px-6 py-5">
            {missingParams ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-[12.5px] text-red-700">
                Ugyldig eller ufuldstændig OAuth-forespørgsel (`client_id`, `redirect_uri` eller PKCE `code_challenge` mangler).
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-[#E6E9F0] bg-[#F8FAFC] p-3.5">
                  <div className="mb-2 flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Adgangsniveau
                  </div>
                  <ul className="space-y-1.5 text-[12.5px] text-[#334155]">
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                      Læs shops, annoncer, omsætningsestimater &amp; analyser
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                      Administrer mapper, noter, transskribering &amp; brand-scouting
                    </li>
                  </ul>
                </div>

                <div>
                  <label
                    htmlFor="flake-mcp-key"
                    className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[#334155]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#64748B]" />
                    Flake MCP API-nøgle
                  </label>
                  <input
                    id="flake-mcp-key"
                    type="password"
                    autoFocus
                    autoComplete="current-password"
                    placeholder="flk_mcp_..."
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !submitting) {
                        void handleDecision("approve");
                      }
                    }}
                    className="w-full rounded-xl border border-[#D8DFEC] bg-white px-3.5 py-2.5 font-mono text-[13px] text-[#0F172A] outline-none transition-colors focus:border-[#0027eb]"
                  />
                  <p className="mt-1.5 text-[11.5px] text-[#64748B]">
                    Bekræft med din `FLAKE_MCP_API_KEY` for at udstede et sikkert OAuth-token.
                  </p>
                </div>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] text-red-700">
                    {error}
                  </div>
                )}

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting !== null}
                    onClick={() => void handleDecision("deny")}
                    className="flex-1 rounded-xl border border-[#E2E6EF] bg-white px-4 py-2.5 text-[13px] font-semibold text-[#475569] transition-colors hover:bg-[#F8FAFC] disabled:opacity-60"
                  >
                    Annuller
                  </button>
                  <button
                    type="button"
                    disabled={submitting !== null}
                    onClick={() => void handleDecision("approve")}
                    className="inline-flex flex-[1.6] items-center justify-center gap-2 rounded-xl bg-[#0027eb] px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#0020c4] disabled:opacity-60"
                  >
                    {submitting === "approve" ? (
                      "Godkender..."
                    ) : (
                      <>
                        Godkend &amp; forbind
                        <ArrowRight className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
