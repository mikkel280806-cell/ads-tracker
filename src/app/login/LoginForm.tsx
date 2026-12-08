"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  LogOut,
  UserPlus,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  isAuthRequired,
  isSupabaseAuthConfigured,
  sanitizeAuthNextPath,
} from "@/lib/supabase/config";
import {
  clearLoggedInClient,
  markLoggedInClient,
  markReturningUserClient,
} from "@/lib/supabase/returning";

type AuthMode = "login" | "signup";

function GoogleColorIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function formatAuthError(rawError: string | null): string | null {
  if (!rawError) return null;
  const trimmed = rawError.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (
    lower.includes("provider is not enabled") ||
    lower.includes("unsupported provider") ||
    lower === "provider_not_enabled"
  ) {
    return "Google-login er ikke aktiveret i Supabase endnu. Slå Google til under Authentication → Providers → Google.";
  }
  if (lower.includes("invalid login credentials")) {
    return "Forkert e-mail eller adgangskode.";
  }
  if (lower.includes("email not confirmed")) {
    return "Bekræft venligst din e-mail via linket i din indbakke, før du logger ind.";
  }
  if (lower.includes("user already registered")) {
    return "Der findes allerede en konto med denne e-mail. Prøv at logge ind i stedet.";
  }
  if (lower.includes("access_denied") || lower.includes("cancel")) {
    return "Login blev annulleret.";
  }
  if (lower === "supabase_not_configured") {
    return "Supabase Auth er ikke konfigureret i miljøvariablerne.";
  }
  if (lower === "missing_code" || lower === "auth_callback_failed") {
    return "Kunne ikke gennemføre login. Tjek at callback-URL'en er tilføjet i Supabase.";
  }

  return trimmed;
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [mode, setMode] = useState<AuthMode>(() =>
    searchParams.get("mode") === "signup" ? "signup" : "login"
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submittingEmail, setSubmittingEmail] = useState(false);
  const [submittingGoogle, setSubmittingGoogle] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  const authConfigured = isSupabaseAuthConfigured();
  const requireAuth = isAuthRequired();
  const nextPath = useMemo(
    () => sanitizeAuthNextPath(searchParams.get("next")),
    [searchParams]
  );

  const queryError =
    searchParams.get("error_description") || searchParams.get("error");
  const errorText = useMemo(
    () => formatAuthError(runtimeError || queryError),
    [runtimeError, queryError]
  );

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    let active = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active) {
          setCurrentUser(data.user ?? null);
          if (data.user) {
            markReturningUserClient();
            markLoggedInClient();
          }
        }
      })
      .catch(() => {
        // ignore
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) {
        setCurrentUser(session?.user ?? null);
        if (session?.user) {
          markReturningUserClient();
          markLoggedInClient();
        }
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setRuntimeError(null);
    setInfoMessage(null);
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuntimeError(null);
    setInfoMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setRuntimeError("Indtast både e-mail og adgangskode.");
      return;
    }
    if (mode === "signup" && password.length < 6) {
      setRuntimeError("Adgangskoden skal være mindst 6 tegn.");
      return;
    }

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setRuntimeError("supabase_not_configured");
      return;
    }

    setSubmittingEmail(true);
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setRuntimeError(error.message);
          return;
        }
        markReturningUserClient();
        markLoggedInClient();
        router.push(nextPath);
        router.refresh();
      } else {
        const callbackUrl = new URL("/auth/callback", window.location.origin);
        if (nextPath && nextPath !== "/") {
          callbackUrl.searchParams.set("next", nextPath);
        }
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: callbackUrl.toString(),
          },
        });
        if (error) {
          setRuntimeError(error.message);
          return;
        }
        markReturningUserClient();
        if (data.session) {
          markLoggedInClient();
          router.push(nextPath);
          router.refresh();
        } else {
          setInfoMessage(
            "Konto oprettet! Tjek din indbakke for at bekræfte din e-mail."
          );
        }
      }
    } catch (err) {
      setRuntimeError(
        err instanceof Error ? err.message : "Der opstod en uventet fejl."
      );
    } finally {
      setSubmittingEmail(false);
    }
  };

  const handleForgotPassword = async () => {
    setRuntimeError(null);
    setInfoMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setRuntimeError("Indtast din e-mailadresse først for at nulstille adgangskoden.");
      return;
    }

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setRuntimeError("supabase_not_configured");
      return;
    }

    setResettingPassword(true);
    try {
      const callbackUrl = new URL("/auth/callback", window.location.origin);
      const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: callbackUrl.toString(),
      });
      if (error) {
        setRuntimeError(error.message);
        return;
      }
      setInfoMessage("Vi har sendt et link til nulstilling af adgangskode på din e-mail.");
    } catch (err) {
      setRuntimeError(
        err instanceof Error ? err.message : "Kunne ikke sende nulstillingsmail."
      );
    } finally {
      setResettingPassword(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setRuntimeError(null);
    setInfoMessage(null);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setRuntimeError("supabase_not_configured");
      return;
    }

    setSubmittingGoogle(true);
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
        setSubmittingGoogle(false);
      }
    } catch (err) {
      setRuntimeError(
        err instanceof Error ? err.message : "Kunne ikke starte Google-login."
      );
      setSubmittingGoogle(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      clearLoggedInClient();
      const supabase = createSupabaseBrowserClient();
      if (supabase) await supabase.auth.signOut();
      await fetch("/auth/signout", { method: "POST" }).catch(() => {});
      setCurrentUser(null);
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  const anyLoading = submittingEmail || submittingGoogle || resettingPassword;

  return (
    <div className="relative flex min-h-screen w-full flex-col items-center justify-center overflow-hidden bg-[#F7F8FA] px-4 py-10 text-[#101828]">
      {/* Subtle fading square grid background matching reference */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(15, 23, 42, 0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(15, 23, 42, 0.045) 1px, transparent 1px)",
          backgroundSize: "52px 52px",
          maskImage:
            "radial-gradient(ellipse 68% 68% at 50% 50%, #000 42%, transparent 100%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 68% 68% at 50% 50%, #000 42%, transparent 100%)",
        }}
      />

      <div className="relative z-10 w-full max-w-[420px]">
        <div className="overflow-hidden rounded-[24px] border border-[#E9ECF1] bg-white shadow-[0_14px_40px_-14px_rgba(15,23,42,0.09),0_2px_6px_rgba(15,23,42,0.03)]">
          <div className="px-7 pb-6 pt-7 sm:px-8 sm:pt-8">
            {currentUser ? (
              <div className="space-y-5">
                <div className="flex flex-col items-center text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border border-[#E4E7EC] bg-[#F2F4F7] text-[14px] font-semibold text-[#101828]">
                    {typeof currentUser.user_metadata?.avatar_url === "string" ||
                    typeof currentUser.user_metadata?.picture === "string" ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={
                          (currentUser.user_metadata.avatar_url as string) ||
                          (currentUser.user_metadata.picture as string)
                        }
                        alt={currentUser.email || "Bruger"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      (currentUser.email || "F").slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <p className="text-[15px] font-semibold text-[#101828]">
                    {typeof currentUser.user_metadata?.full_name === "string" &&
                    currentUser.user_metadata.full_name.trim()
                      ? currentUser.user_metadata.full_name
                      : "Du er logget ind"}
                  </p>
                  <p className="mt-0.5 text-[13px] text-[#667085]">
                    {currentUser.email}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => router.push(nextPath)}
                    className="flex h-11 w-full items-center justify-center rounded-[11px] bg-gradient-to-b from-[#2B2F38] to-[#111318] text-[14px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_2px_6px_rgba(16,24,40,0.18)] transition-all hover:from-[#343944] hover:to-[#181B22] active:scale-[0.99]"
                  >
                    Continue to Flake
                  </button>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    disabled={signingOut}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-[11px] border border-[#E4E7EC] bg-white text-[13.5px] font-semibold text-[#344054] shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:bg-[#F9FAFB] disabled:opacity-60"
                  >
                    {signingOut ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <LogOut className="h-4 w-4" />
                    )}
                    Sign out
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Top Segmented Pill Switcher (Login / Sign Up) */}
                <div className="mb-6 flex justify-center">
                  <div
                    role="tablist"
                    aria-label="Auth mode"
                    className="inline-flex items-center rounded-[10px] bg-[#F2F4F7] p-[3px]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === "login"}
                      onClick={() => switchMode("login")}
                      className={`inline-flex items-center gap-1.5 rounded-[7px] px-3.5 py-1.5 text-[13px] font-medium transition-all ${
                        mode === "login"
                          ? "bg-white text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.08)]"
                          : "text-[#667085] hover:text-[#344054]"
                      }`}
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      Login
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === "signup"}
                      onClick={() => switchMode("signup")}
                      className={`inline-flex items-center gap-1.5 rounded-[7px] px-3.5 py-1.5 text-[13px] font-medium transition-all ${
                        mode === "signup"
                          ? "bg-white text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.08)]"
                          : "text-[#667085] hover:text-[#344054]"
                      }`}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Sign Up
                    </button>
                  </div>
                </div>

                {/* Error & Info Banners */}
                {errorText && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2 rounded-[11px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-[12.5px] leading-snug text-[#991B1B]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                    <span>{errorText}</span>
                  </div>
                )}

                {infoMessage && (
                  <div
                    role="status"
                    className="mb-4 flex items-start gap-2 rounded-[11px] border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2.5 text-[12.5px] leading-snug text-[#166534]"
                  >
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
                    <span>{infoMessage}</span>
                  </div>
                )}

                {/* Email & Password Form */}
                <form onSubmit={handleEmailSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="flake-email"
                      className="mb-1.5 block text-[13px] font-medium text-[#1D2939]"
                    >
                      Email address
                    </label>
                    <input
                      id="flake-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter your email address"
                      disabled={!authConfigured || anyLoading}
                      className="h-11 w-full rounded-[11px] border border-[#E4E7EC] bg-white px-3.5 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5 disabled:bg-[#F9FAFB] disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label
                        htmlFor="flake-password"
                        className="block text-[13px] font-medium text-[#1D2939]"
                      >
                        Password
                      </label>
                      {mode === "login" && (
                        <button
                          type="button"
                          onClick={handleForgotPassword}
                          disabled={!authConfigured || anyLoading}
                          className="text-[12.5px] font-semibold text-[#101828] transition-opacity hover:underline disabled:opacity-50"
                        >
                          {resettingPassword ? "Sending..." : "Forgot password?"}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="flake-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={
                          mode === "login" ? "current-password" : "new-password"
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === "login"
                            ? "Enter your password"
                            : "Create a password (min. 6 chars)"
                        }
                        disabled={!authConfigured || anyLoading}
                        className="h-11 w-full rounded-[11px] border border-[#E4E7EC] bg-white pl-3.5 pr-10 text-[14px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5 disabled:bg-[#F9FAFB] disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={
                          showPassword ? "Skjul adgangskode" : "Vis adgangskode"
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#667085] transition-colors hover:text-[#101828]"
                      >
                        {showPassword ? (
                          <Eye className="h-4 w-4" />
                        ) : (
                          <EyeOff className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={!authConfigured || anyLoading}
                    className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-[11px] bg-gradient-to-b from-[#2B2F38] to-[#111318] text-[14px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_2px_6px_rgba(16,24,40,0.18)] transition-all hover:from-[#343944] hover:to-[#181B22] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submittingEmail && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    {mode === "login" ? "Log In" : "Sign Up"}
                  </button>
                </form>

                {/* Subtle OR Divider */}
                <div className="my-5 flex items-center gap-3">
                  <span className="h-px flex-1 bg-[#EAECF0]" />
                  <span className="text-[11px] font-medium tracking-[0.06em] text-[#98A2B3]">
                    OR
                  </span>
                  <span className="h-px flex-1 bg-[#EAECF0]" />
                </div>

                {/* Continue with Google */}
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={!authConfigured || anyLoading}
                  className="flex h-11 w-full items-center justify-center gap-2.5 rounded-[11px] border border-[#E4E7EC] bg-white text-[13.5px] font-semibold text-[#1D2939] shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:border-[#D0D5DD] hover:bg-[#F9FAFB] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submittingGoogle ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#475467]" />
                  ) : (
                    <GoogleColorIcon className="h-4 w-4" />
                  )}
                  Continue with Google
                </button>
              </>
            )}
          </div>

          {/* Separated Footer Strip matching reference */}
          {!currentUser && (
            <div className="border-t border-[#EAECF0] bg-[#F9FAFB] px-7 py-4 text-center text-[13px] text-[#667085]">
              {mode === "login" ? (
                <>
                  Don&apos;t have an account yet?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("signup")}
                    className="font-semibold text-[#101828] underline underline-offset-2 transition-opacity hover:opacity-75"
                  >
                    Sign up
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("login")}
                    className="font-semibold text-[#101828] underline underline-offset-2 transition-opacity hover:opacity-75"
                  >
                    Log in
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {!currentUser && !requireAuth && (
          <div className="mt-4 text-center">
            <Link
              href={nextPath}
              className="text-[12px] font-medium text-[#667085] transition-colors hover:text-[#101828]"
            >
              Fortsæt til Flake uden login →
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
