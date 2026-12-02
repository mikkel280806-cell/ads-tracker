"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { AlertCircle, ArrowRight, Check, Loader2, LogOut, ShieldCheck } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  isAuthRequired,
  isSupabaseAuthConfigured,
  sanitizeAuthNextPath,
} from "@/lib/supabase/config";

function GoogleGlyph({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="none"
    >
      <path
        d="M21.805 10.023H12v4.14h5.617c-.242 1.335-.98 2.467-2.094 3.226v2.675h3.385c1.98-1.823 3.122-4.51 3.122-7.697 0-.786-.074-1.547-.225-2.344Z"
        fill="currentColor"
        opacity="0.92"
      />
      <path
        d="M12 22c2.835 0 5.212-.94 6.95-2.536l-3.385-2.675c-.94.632-2.142 1.007-3.565 1.007-2.742 0-5.066-1.852-5.896-4.342H2.607v2.757C4.335 19.644 7.89 22 12 22Z"
        fill="currentColor"
        opacity="0.82"
      />
      <path
        d="M6.104 13.454A6.01 6.01 0 0 1 5.79 12c0-.505.088-.996.314-1.454V7.789H2.607A9.99 9.99 0 0 0 2 12c0 1.614.387 3.14 1.072 4.492l3.032-3.038Z"
        fill="currentColor"
        opacity="0.72"
      />
      <path
        d="M12 6.204c1.542 0 2.927.53 4.017 1.573l3.014-3.014C17.207 3.058 14.83 2 12 2 7.89 2 4.335 4.356 2.607 7.789l3.497 2.757C6.934 8.056 9.258 6.204 12 6.204Z"
        fill="currentColor"
      />
    </svg>
  );
}

function formatDanishAuthError(rawError: string | null): {
  title: string;
  detail: string;
} | null {
  if (!rawError) return null;
  const trimmed = rawError.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (
    lower.includes("provider is not enabled") ||
    lower.includes("unsupported provider") ||
    lower === "provider_not_enabled"
  ) {
    return {
      title: "Google-login er ikke aktiveret i Supabase endnu",
      detail:
        "Slå Google til under Supabase Dashboard → Authentication → Providers → Google, og tilføj dit Google OAuth Client ID og Client Secret.",
    };
  }

  if (lower.includes("access_denied") || lower.includes("cancel")) {
    return {
      title: "Login blev annulleret",
      detail: "Du annullerede Google-godkendelsen. Prøv igen når du er klar.",
    };
  }

  if (lower === "supabase_not_configured") {
    return {
      title: "Supabase Auth er ikke konfigureret",
      detail:
        "Tilføj NEXT_PUBLIC_SUPABASE_URL og NEXT_PUBLIC_SUPABASE_ANON_KEY i miljøvariablerne.",
    };
  }

  if (lower === "missing_code" || lower === "auth_callback_failed") {
    return {
      title: "Kunne ikke gennemføre login",
      detail:
        "Autorisationskoden fra Google kunne ikke valideres. Tjek at callback-URL'en er tilføjet under Redirect URLs i Supabase, og prøv igen.",
    };
  }

  return {
    title: "Der opstod en fejl ved login",
    detail: trimmed,
  };
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  const authConfigured = isSupabaseAuthConfigured();
  const requireAuth = isAuthRequired();
  const nextPath = useMemo(
    () => sanitizeAuthNextPath(searchParams.get("next")),
    [searchParams]
  );

  const queryError =
    searchParams.get("error_description") || searchParams.get("error");
  const displayError = useMemo(
    () => formatDanishAuthError(runtimeError || queryError),
    [runtimeError, queryError]
  );

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    let active = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active) setCurrentUser(data.user ?? null);
      })
      .catch(() => {
        // ignore
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setCurrentUser(session?.user ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setRuntimeError(null);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setRuntimeError("supabase_not_configured");
      return;
    }

    setSubmitting(true);
    try {
      const callbackUrl = new URL("/auth/callback", window.location.origin);
      if (nextPath && nextPath !== "/") {
        callbackUrl.searchParams.set("next", nextPath);
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl.toString(),
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (error) {
        setRuntimeError(error.message);
        setSubmitting(false);
      }
    } catch {
      setRuntimeError("Netværksfejl ved forbindelse til Google. Prøv igen.");
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        await supabase.auth.signOut();
      }
      await fetch("/auth/signout", { method: "POST" }).catch(() => undefined);
      setCurrentUser(null);
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="fixed inset-0 overflow-y-auto bg-[#F7F8FB] px-4 py-10 text-[#0F172A]">
      {/* Subtle Cobalt top aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-72"
        style={{
          background:
            "radial-gradient(60% 100% at 50% 0%, rgba(0, 39, 235, 0.06) 0%, rgba(0, 39, 235, 0) 75%)",
        }}
      />

      <div className="relative mx-auto flex min-h-full max-w-[404px] flex-col justify-center">
        <div className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white shadow-[0_20px_44px_-14px_rgba(15,23,42,0.09),0_2px_8px_rgba(15,23,42,0.04)]">
          {/* Header */}
          <div className="border-b border-[#ECEFF5] px-7 pb-6 pt-7">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-[#E6E9F0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/icons/icon-192.png"
                  alt="Flake"
                  className="h-8 w-8 object-contain select-none"
                />
              </div>
              <div>
                <span className="block font-display text-[17px] font-bold tracking-[-0.025em] text-[#0F172A]">
                  Flake
                </span>
                <span className="block text-[11.5px] font-medium text-[#64748B]">
                  E-commerce &amp; Meta Ad Intelligence
                </span>
              </div>
            </div>

            <h1 className="mt-6 font-display text-[21px] font-semibold tracking-[-0.02em] text-[#0F172A]">
              Log ind på din konto
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#64748B]">
              Fortsæt med Google for at synkronisere dine mapper, gemte annoncer og AI-analyser.
            </p>
          </div>

          {/* Body */}
          <div className="space-y-4 px-7 py-6">
            {currentUser && (
              <div className="rounded-xl border border-[#E6E9F0] bg-[#F8FAFC] p-3.5">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-[#0F172A]">
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
                  Du er allerede logget ind
                </div>
                <p className="mt-1 truncate text-[12px] text-[#64748B]">
                  {currentUser.email}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <Link
                    href={nextPath}
                    className="adtrack-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold text-white"
                  >
                    Gå til Flake
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <button
                    type="button"
                    disabled={signingOut}
                    onClick={() => void handleSignOut()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E6EF] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-60"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Log ud
                  </button>
                </div>
              </div>
            )}

            {displayError && (
              <div
                role="alert"
                className="rounded-xl border border-[#E2E6EF] bg-[#F8FAFC] px-3.5 py-3 text-[12.5px] text-[#0F172A]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#0F172A]" />
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F172A]">
                      {displayError.title}
                    </p>
                    <p className="mt-0.5 leading-relaxed text-[#475569]">
                      {displayError.detail}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={submitting || !authConfigured}
              onClick={() => void handleGoogleSignIn()}
              className="adtrack-btn-primary flex w-full items-center justify-center gap-2.5 rounded-xl px-4 py-3 text-[13.5px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Forbinder til Google...
                </>
              ) : (
                <>
                  <GoogleGlyph className="h-4 w-4" />
                  Fortsæt med Google
                </>
              )}
            </button>

            <div className="flex items-center gap-2 rounded-xl border border-[#ECEFF5] bg-[#FAFBFC] px-3.5 py-2.5 text-[11.5px] text-[#64748B]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
              <span>
                Sikker OAuth 2.0-godkendelse via Supabase Auth. Ingen adgangskoder gemmes.
              </span>
            </div>
          </div>
        </div>

        {/* Optional bypass link while NEXT_PUBLIC_REQUIRE_AUTH !== "true" */}
        {!requireAuth && (
          <div className="mt-5 text-center">
            <Link
              href={nextPath}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#64748B] transition-colors hover:text-[#0F172A]"
            >
              Fortsæt til Flake uden login
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
