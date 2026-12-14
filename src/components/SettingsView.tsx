"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Languages,
  Loader2,
  LogOut,
  Plug,
  ShieldCheck,
  SlidersHorizontal,
  User as UserIcon,
} from "lucide-react";
import type { ConnectorStatus } from "@/lib/types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  clearLoggedInClient,
  markReturningUserClient,
  RETURNING_USER_COOKIE,
  resolveSharedCookieDomain,
} from "@/lib/supabase/returning";

type SettingsSection = "profile" | "preferences" | "security" | "integrations";
type DefaultMarket = "ALL" | "DK" | "US";
type ProfileLanguage = "en";

interface ProfileData {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
  company: string;
  role: string;
  business_niche?: string;
  business_description?: string;
  preferred_formats?: string[];
  default_market: DefaultMarket;
  preferred_language: ProfileLanguage;
  created_at: string | null;
  updated_at: string | null;
  providers: string[];
}

const BUSINESS_PROFILE_STORAGE_KEY = "flake_business_profile_v1";

const FOR_YOU_FORMAT_OPTIONS = [
  "UGC",
  "Founder Ad",
  "Product Demo",
  "Before & After",
  "Us vs Them",
  "AI Drama",
  "Pixar / 3D Animation",
  "Claymation",
  "Unboxing",
  "Testimonial",
  "Offer Ad",
  "Skit / Comedy",
] as const;

function cacheBusinessProfileLocal(profile: {
  company?: string;
  role?: string;
  business_niche?: string;
  business_description?: string;
  preferred_formats?: string[];
  default_market?: DefaultMarket;
}) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      BUSINESS_PROFILE_STORAGE_KEY,
      JSON.stringify({
        company: profile.company || "",
        role: profile.role || "",
        business_niche: profile.business_niche || "",
        business_description: profile.business_description || "",
        preferred_formats: Array.isArray(profile.preferred_formats)
          ? profile.preferred_formats
          : [],
        default_market: profile.default_market || "ALL",
      })
    );
  } catch {
    // ignore storage restrictions
  }
}

interface ProfileApiResponse {
  ok: boolean;
  error?: string;
  profile?: ProfileData;
  connectors?: ConnectorStatus;
  endpoints?: {
    app: string;
    mcp: string;
    skill: string;
  };
}

const MARKET_OPTIONS: Array<{
  id: DefaultMarket;
  label: string;
  description: string;
}> = [
  {
    id: "ALL",
    label: "Alle markeder",
    description: "Vis både danske og globale brands som standard",
  },
  {
    id: "DK",
    label: "Danmark (DK)",
    description: "Start direkte med danske e-commerce brands",
  },
  {
    id: "US",
    label: "USA / Global",
    description: "Start direkte med internationale DTC-brands",
  },
];

const LANGUAGE_OPTIONS: Array<{
  id: ProfileLanguage;
  label: string;
  description: string;
}> = [
  {
    id: "en",
    label: "Engelsk (English)",
    description: "Oversæt annonce-copy og video-scripts til engelsk i Ad Inspect",
  },
];

const NAV_ITEMS: Array<{
  id: SettingsSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "profile", label: "Profil", icon: UserIcon },
  { id: "preferences", label: "Præferencer", icon: SlidersHorizontal },
  { id: "security", label: "Sikkerhed & Login", icon: ShieldCheck },
  { id: "integrations", label: "MCP & Integrationer", icon: Plug },
];

function formatDateDa(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("da-DK", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function getInitials(name: string, email: string): string {
  const base = name.trim() || email.split("@")[0] || "F";
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return base.slice(0, 2).toUpperCase();
}

function formatProviderLabel(provider: string): string {
  const lower = provider.toLowerCase();
  if (lower === "google") return "Google";
  if (lower === "email") return "E-mail & adgangskode";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

export function SettingsView() {
  const router = useRouter();
  const [activeSection, setActiveSection] = useState<SettingsSection>("profile");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [connectors, setConnectors] = useState<ConnectorStatus | null>(null);
  const [endpoints, setEndpoints] = useState<{
    app: string;
    mcp: string;
    skill: string;
  }>({
    app: "https://app.tryflake.com",
    mcp: "https://app.tryflake.com/mcp",
    skill: "https://app.tryflake.com/mcp/skill.md",
  });

  // Editable Profile fields
  const [fullName, setFullName] = useState("");
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [businessNiche, setBusinessNiche] = useState("");
  const [businessDescription, setBusinessDescription] = useState("");
  const [preferredFormats, setPreferredFormats] = useState<string[]>([]);
  const [defaultMarket, setDefaultMarket] = useState<DefaultMarket>("ALL");
  const [preferredLanguage, setPreferredLanguage] = useState<ProfileLanguage>("en");
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Save states
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsSaved, setPrefsSaved] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageSaved, setLanguageSaved] = useState(false);
  const [languageError, setLanguageError] = useState<string | null>(null);

  // Password update state
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Returning cookie state
  const [rememberDevice, setRememberDevice] = useState(true);

  // Copy state & sign-out state
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch("/api/profile", { cache: "no-store" });
        if (res.status === 401) {
          router.replace("/login?next=/settings");
          return;
        }
        const data = (await res.json()) as ProfileApiResponse;
        if (!res.ok || !data.ok || !data.profile) {
          throw new Error(data.error || "Kunne ikke indlæse din profil.");
        }
        if (cancelled) return;

        setProfile(data.profile);
        setFullName(data.profile.full_name || "");
        setCompany(data.profile.company || "");
        setRole(data.profile.role || "");
        setBusinessNiche(data.profile.business_niche || "");
        setBusinessDescription(data.profile.business_description || "");
        setPreferredFormats(
          Array.isArray(data.profile.preferred_formats)
            ? data.profile.preferred_formats
            : []
        );
        setDefaultMarket(data.profile.default_market || "ALL");
        cacheBusinessProfileLocal(data.profile);
        const resolvedLang: ProfileLanguage =
          data.profile.preferred_language === "en" ? "en" : "en";
        setPreferredLanguage(resolvedLang);
        try {
          localStorage.setItem("flake_profile_language", resolvedLang);
        } catch {
          // ignore storage restrictions
        }
        if (data.connectors) setConnectors(data.connectors);
        if (data.endpoints) setEndpoints(data.endpoints);
        markReturningUserClient();
        setRememberDevice(true);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Der opstod en fejl."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadProfile();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const initials = useMemo(
    () => getInitials(fullName || profile?.full_name || "", profile?.email || ""),
    [fullName, profile?.full_name, profile?.email]
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileSaved(false);
    setProfileError(null);

    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          company: company.trim(),
          role: role.trim(),
          business_niche: businessNiche.trim(),
          business_description: businessDescription.trim(),
          preferred_formats: preferredFormats,
        }),
      });
      const data = (await res.json()) as ProfileApiResponse;
      if (!res.ok || !data.ok || !data.profile) {
        throw new Error(data.error || "Kunne ikke gemme profilen.");
      }
      setProfile(data.profile);
      setFullName(data.profile.full_name || "");
      setCompany(data.profile.company || "");
      setRole(data.profile.role || "");
      setBusinessNiche(data.profile.business_niche || "");
      setBusinessDescription(data.profile.business_description || "");
      setPreferredFormats(
        Array.isArray(data.profile.preferred_formats)
          ? data.profile.preferred_formats
          : []
      );
      cacheBusinessProfileLocal(data.profile);
      setProfileSaved(true);
      router.refresh();
      window.setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : "Kunne ikke gemme ændringer."
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveMarketPreference = async (market: DefaultMarket) => {
    setDefaultMarket(market);
    setSavingPrefs(true);
    setPrefsSaved(false);
    setPrefsError(null);

    try {
      try {
        localStorage.setItem("flake_default_market", market);
      } catch {
        // ignore storage restrictions
      }
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ default_market: market }),
      });
      const data = (await res.json()) as ProfileApiResponse;
      if (!res.ok || !data.ok || !data.profile) {
        throw new Error(data.error || "Kunne ikke gemme præference.");
      }
      setProfile(data.profile);
      cacheBusinessProfileLocal(data.profile);
      setPrefsSaved(true);
      window.setTimeout(() => setPrefsSaved(false), 2500);
    } catch (err) {
      setPrefsError(
        err instanceof Error ? err.message : "Kunne ikke gemme marked."
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSaveLanguagePreference = async (lang: ProfileLanguage) => {
    setPreferredLanguage(lang);
    setSavingLanguage(true);
    setLanguageSaved(false);
    setLanguageError(null);

    try {
      try {
        localStorage.setItem("flake_profile_language", lang);
      } catch {
        // ignore storage restrictions
      }
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferred_language: lang }),
      });
      const data = (await res.json()) as ProfileApiResponse;
      if (!res.ok || !data.ok || !data.profile) {
        throw new Error(data.error || "Kunne ikke gemme sprog.");
      }
      setProfile(data.profile);
      setLanguageSaved(true);
      window.setTimeout(() => setLanguageSaved(false), 2500);
    } catch (err) {
      setLanguageError(
        err instanceof Error ? err.message : "Kunne ikke gemme sprog."
      );
    } finally {
      setSavingLanguage(false);
    }
  };

  const handleToggleRememberDevice = () => {
    if (typeof document === "undefined" || typeof window === "undefined") return;

    if (rememberDevice) {
      const domain = resolveSharedCookieDomain(window.location.hostname);
      document.cookie = `${RETURNING_USER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
      if (domain) {
        document.cookie = `${RETURNING_USER_COOKIE}=; Path=/; Domain=${domain}; Max-Age=0; SameSite=Lax; Secure`;
      }
      setRememberDevice(false);
    } else {
      markReturningUserClient();
      setRememberDevice(true);
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);

    if (newPassword.length < 6) {
      setPasswordError("Adgangskoden skal være mindst 6 tegn.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Adgangskoderne matcher ikke.");
      return;
    }

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setPasswordError("Supabase Auth er ikke tilgængelig.");
      return;
    }

    setSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        throw new Error(error.message);
      }
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved(true);
      window.setTimeout(() => setPasswordSaved(false), 3500);
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : "Kunne ikke opdatere adgangskode."
      );
    } finally {
      setSavingPassword(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      markReturningUserClient();
      clearLoggedInClient();
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        await supabase.auth.signOut();
      }
      await fetch("/auth/signout", { method: "POST" }).catch(() => undefined);
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  const connectorRows = useMemo(() => {
    if (!connectors) return [];
    return [
      {
        label: "Supabase Database & Auth",
        detail: "Brugerdata, swipe-file mapper og pgvector-søgning",
        active: connectors.supabase,
      },
      {
        label: "Gemini AI",
        detail: "Foreplay-style kreativ analyse og semantisk AI-søgning",
        active: connectors.geminiAi,
      },
      {
        label: "Video-transskription",
        detail: "Automatisk udtrækning af tale og hooks fra video-ads",
        active: connectors.transcription,
      },
      {
        label: "Flake MCP Server",
        detail: "Tilslut Claude, ChatGPT, Gemini eller Cursor direkte til Flake",
        active: connectors.mcp,
      },
      {
        label: "Meta Ad Library Sync",
        detail: "Brand-scouting og løbende opdatering af annoncer",
        active: connectors.scrapeCreators || connectors.apify,
      },
    ];
  }, [connectors]);

  const showAvatar = Boolean(profile?.avatar_url && !avatarFailed);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#101828]">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#E6E9F0] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1040px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E9F0] bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-[#344054] transition-colors hover:border-[#D0D5DD] hover:bg-[#F9FAFB] hover:text-[#101828]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Tilbage til Flake</span>
            </Link>
            <span className="hidden h-4 w-px bg-[#E6E9F0] sm:block" />
            <h1 className="hidden font-display text-[14px] font-semibold tracking-[-0.01em] text-[#101828] sm:block">
              Profil & Indstillinger
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E9F0] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#344054] transition-colors hover:border-[#D0D5DD] hover:bg-[#F9FAFB] hover:text-[#101828] disabled:opacity-60"
          >
            {signingOut ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="h-3.5 w-3.5" />
            )}
            <span>{signingOut ? "Logger ud..." : "Log ud"}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6 sm:py-10">
        {/* Page heading */}
        <div className="mb-7">
          <h2 className="font-display text-[22px] font-semibold tracking-[-0.02em] text-[#101828]">
            Konto & Indstillinger
          </h2>
          <p className="mt-1 text-[13.5px] text-[#667085]">
            Administrer din profil, standardmarked, login-sikkerhed og tilslutning
            til Flake MCP.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-[#E6E9F0] bg-white py-20 text-[13.5px] text-[#667085]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Indlæser dine kontooplysninger...
          </div>
        ) : loadError ? (
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3.5 text-[13.5px] text-[#991B1B]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-6 md:flex-row md:items-start">
            {/* Left Sidebar Nav (horizontal pills on mobile) */}
            <nav
              aria-label="Indstillingssektioner"
              className="flex gap-1.5 overflow-x-auto pb-1 md:w-56 md:shrink-0 md:flex-col md:overflow-visible md:pb-0"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-white text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-[#E6E9F0]"
                        : "text-[#667085] hover:bg-white/70 hover:text-[#101828]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? "text-[#101828]" : "text-[#667085]"
                      }`}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Right Main Content Column */}
            <div className="min-w-0 flex-1 space-y-6">
              {/* SECTION 1: PROFIL */}
              {activeSection === "profile" && (
                <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                  <div className="border-b border-[#EAECF0] px-6 py-5">
                    <div className="flex flex-wrap items-center gap-4">
                      {showAvatar ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={profile!.avatar_url!}
                          alt={fullName || profile?.email || "Bruger"}
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                          className="h-14 w-14 rounded-full object-cover ring-1 ring-[#E6E9F0]"
                        />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#111318] font-display text-[17px] font-semibold text-white">
                          {initials}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-display text-[16px] font-semibold text-[#101828]">
                          {fullName.trim() ||
                            profile?.email?.split("@")[0] ||
                            "Flake-bruger"}
                        </p>
                        <p className="truncate text-[13px] text-[#667085]">
                          {profile?.email}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          {(profile?.providers ?? []).map((provider) => (
                            <span
                              key={provider}
                              className="inline-flex items-center rounded-full border border-[#E4E7EC] bg-[#F9FAFB] px-2.5 py-0.5 text-[11px] font-medium text-[#344054]"
                            >
                              {formatProviderLabel(provider)}
                            </span>
                          ))}
                          {profile?.created_at && (
                            <span className="text-[11.5px] text-[#98A2B3]">
                              Medlem siden {formatDateDa(profile.created_at)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <form onSubmit={handleSaveProfile} className="space-y-5 p-6">
                    {profileError && (
                      <div className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] text-[#991B1B]">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{profileError}</span>
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="profile-fullname"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Fulde navn
                        </label>
                        <input
                          id="profile-fullname"
                          type="text"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Dit navn"
                          maxLength={120}
                          className="h-10 w-full rounded-[10px] border border-[#E4E7EC] bg-white px-3.5 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="profile-company"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Firma / Brand
                        </label>
                        <input
                          id="profile-company"
                          type="text"
                          value={company}
                          onChange={(e) => setCompany(e.target.value)}
                          placeholder="F.eks. Dit brand eller bureau"
                          maxLength={120}
                          className="h-10 w-full rounded-[10px] border border-[#E4E7EC] bg-white px-3.5 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="profile-role"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Rolle
                        </label>
                        <input
                          id="profile-role"
                          type="text"
                          value={role}
                          onChange={(e) => setRole(e.target.value)}
                          placeholder="F.eks. Founder, Creative Strategist"
                          maxLength={120}
                          className="h-10 w-full rounded-[10px] border border-[#E4E7EC] bg-white px-3.5 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="profile-niche"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Branche / Niche
                        </label>
                        <input
                          id="profile-niche"
                          type="text"
                          value={businessNiche}
                          onChange={(e) => setBusinessNiche(e.target.value)}
                          placeholder="F.eks. Ergonomiske møbler, Skincare, Supplements, Footwear"
                          maxLength={160}
                          className="h-10 w-full rounded-[10px] border border-[#E4E7EC] bg-white px-3.5 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="profile-business-desc"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          Om din virksomhed & målgruppe
                        </label>
                        <textarea
                          id="profile-business-desc"
                          rows={2}
                          value={businessDescription}
                          onChange={(e) => setBusinessDescription(e.target.value)}
                          placeholder="Hvad sælger I, og hvilken type inspiration søger du til For You?"
                          maxLength={320}
                          className="w-full resize-none rounded-[10px] border border-[#E4E7EC] bg-white px-3.5 py-2.5 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] transition-colors focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <span className="mb-1.5 block text-[12.5px] font-medium text-[#344054]">
                          Foretrukne ad-stilarter (For You)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {FOR_YOU_FORMAT_OPTIONS.map((fmt) => {
                            const active = preferredFormats.includes(fmt);
                            return (
                              <button
                                key={fmt}
                                type="button"
                                data-no-glass="true"
                                onClick={() =>
                                  setPreferredFormats((prev) =>
                                    prev.includes(fmt)
                                      ? prev.filter((item) => item !== fmt)
                                      : prev.length < 8
                                        ? [...prev, fmt]
                                        : prev
                                  )
                                }
                                className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                                  active
                                    ? "border-[#0027eb] bg-[#0027eb]/10 text-[#0027eb]"
                                    : "border-[#E4E7EC] bg-[#F9FAFB] text-[#475467] hover:border-[#D0D5DD] hover:text-[#101828]"
                                }`}
                              >
                                {fmt}
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 text-[11.5px] text-[#98A2B3]">
                          Bruges sammen med dine likes, gemte mapper og visninger til at skræddersy For You.
                        </p>
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="profile-email"
                          className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                        >
                          E-mailadresse
                        </label>
                        <input
                          id="profile-email"
                          type="email"
                          value={profile?.email || ""}
                          disabled
                          className="h-10 w-full cursor-not-allowed rounded-[10px] border border-[#EAECF0] bg-[#F9FAFB] px-3.5 text-[13.5px] text-[#667085]"
                        />
                        <p className="mt-1 text-[11.5px] text-[#98A2B3]">
                          Din e-mail er knyttet direkte til din login-konto.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#EAECF0] pt-4">
                      <div className="text-[12.5px] font-medium text-[#166534]">
                        {profileSaved && (
                          <span className="inline-flex items-center gap-1.5">
                            <Check className="h-4 w-4" />
                            Profil opdateret
                          </span>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={savingProfile}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-gradient-to-b from-[#2B2F38] to-[#111318] px-4 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_2px_4px_rgba(16,24,40,0.14)] transition-all hover:from-[#343944] hover:to-[#181B22] disabled:opacity-60"
                      >
                        {savingProfile && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Gem profil
                      </button>
                    </div>
                  </form>
                </section>
              )}

              {/* SECTION 2: PRÆFERENCER */}
              {activeSection === "preferences" && (
                <div className="space-y-5">
                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                          Standardmarked
                        </h3>
                        <p className="mt-0.5 text-[13px] text-[#667085]">
                          Vælg hvilket marked Flake åbner i som standard, når du
                          går ind i appen.
                        </p>
                      </div>
                      {savingPrefs ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#667085]" />
                      ) : prefsSaved ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#166534]">
                          <Check className="h-3.5 w-3.5" />
                          Gemt
                        </span>
                      ) : null}
                    </div>

                    {prefsError && (
                      <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] text-[#991B1B]">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{prefsError}</span>
                      </div>
                    )}

                    <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                      {MARKET_OPTIONS.map((option) => {
                        const selected = defaultMarket === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() =>
                              void handleSaveMarketPreference(option.id)
                            }
                            className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                              selected
                                ? "border-[#111318] bg-[#F9FAFB] ring-1 ring-[#111318]"
                                : "border-[#E4E7EC] bg-white hover:border-[#D0D5DD] hover:bg-[#F9FAFB]"
                            }`}
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#101828]">
                                <Globe className="h-3.5 w-3.5 text-[#475467]" />
                                {option.label}
                              </span>
                              {selected && (
                                <Check className="h-3.5 w-3.5 text-[#101828]" />
                              )}
                            </span>
                            <span className="mt-1.5 text-[11.5px] leading-relaxed text-[#667085]">
                              {option.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                          Sprog (Oversættelse)
                        </h3>
                        <p className="mt-0.5 text-[13px] text-[#667085]">
                          Vælg hvilket sprog annonce-copy og video-scripts skal
                          oversættes til i Ad Inspect.
                        </p>
                      </div>
                      {savingLanguage ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#667085]" />
                      ) : languageSaved ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#166534]">
                          <Check className="h-3.5 w-3.5" />
                          Gemt
                        </span>
                      ) : null}
                    </div>

                    {languageError && (
                      <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] text-[#991B1B]">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{languageError}</span>
                      </div>
                    )}

                    <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                      {LANGUAGE_OPTIONS.map((option) => {
                        const selected = preferredLanguage === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() =>
                              void handleSaveLanguagePreference(option.id)
                            }
                            className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                              selected
                                ? "border-[#111318] bg-[#F9FAFB] ring-1 ring-[#111318]"
                                : "border-[#E4E7EC] bg-white hover:border-[#D0D5DD] hover:bg-[#F9FAFB]"
                            }`}
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#101828]">
                                <Languages className="h-3.5 w-3.5 text-[#475467]" />
                                {option.label}
                              </span>
                              {selected && (
                                <Check className="h-3.5 w-3.5 text-[#101828]" />
                              )}
                            </span>
                            <span className="mt-1.5 text-[11.5px] leading-relaxed text-[#667085]">
                              {option.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                      <div>
                        <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                          Husk min konto på denne enhed
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#667085]">
                          Når denne er slået til, sender{" "}
                          <span className="font-medium text-[#344054]">
                            tryflake.com
                          </span>{" "}
                          dig automatisk direkte ind i{" "}
                          <span className="font-medium text-[#344054]">
                            app.tryflake.com
                          </span>
                          , og hvis din session udløber, ryger du direkte til
                          login i stedet for forsiden.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleToggleRememberDevice}
                        className={`shrink-0 rounded-[10px] border px-3.5 py-2 text-[12.5px] font-semibold transition-colors ${
                          rememberDevice
                            ? "border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] hover:bg-[#F2F4F7]"
                            : "border-[#111318] bg-[#111318] text-white hover:bg-[#232730]"
                        }`}
                      >
                        {rememberDevice ? "Aktiv (nulstil)" : "Slå til"}
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {/* SECTION 3: SIKKERHED & LOGIN */}
              {activeSection === "security" && (
                <div className="space-y-5">
                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-[#344054]" />
                      <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                        Sæt eller skift adgangskode
                      </h3>
                    </div>
                    <p className="mt-1 text-[13px] text-[#667085]">
                      Tilføj eller opdater en adgangskode, så du også kan logge
                      ind med e-mail ud over Google.
                    </p>

                    <form
                      onSubmit={handlePasswordUpdate}
                      className="mt-5 space-y-4"
                    >
                      {passwordError && (
                        <div className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] text-[#991B1B]">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>{passwordError}</span>
                        </div>
                      )}

                      {passwordSaved && (
                        <div className="flex items-start gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-[12.5px] text-[#166534]">
                          <Check className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>Din adgangskode er blevet opdateret.</span>
                        </div>
                      )}

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="new-password"
                            className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                          >
                            Ny adgangskode
                          </label>
                          <div className="relative">
                            <input
                              id="new-password"
                              type={showPassword ? "text" : "password"}
                              autoComplete="new-password"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Mindst 6 tegn"
                              className="h-10 w-full rounded-[10px] border border-[#E4E7EC] bg-white pl-3.5 pr-9 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((prev) => !prev)}
                              aria-label={
                                showPassword
                                  ? "Skjul adgangskode"
                                  : "Vis adgangskode"
                              }
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#667085] hover:text-[#101828]"
                            >
                              {showPassword ? (
                                <Eye className="h-4 w-4" />
                              ) : (
                                <EyeOff className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="confirm-password"
                            className="mb-1.5 block text-[12.5px] font-medium text-[#344054]"
                          >
                            Bekræft adgangskode
                          </label>
                          <input
                            id="confirm-password"
                            type={showPassword ? "text" : "password"}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Gentag adgangskode"
                            className="h-10 w-full rounded-[10px] border border-[#E4E7EC] bg-white px-3.5 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] focus:border-[#111318] focus:outline-none focus:ring-2 focus:ring-[#111318]/5"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end border-t border-[#EAECF0] pt-4">
                        <button
                          type="submit"
                          disabled={
                            savingPassword || !newPassword || !confirmPassword
                          }
                          className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-gradient-to-b from-[#2B2F38] to-[#111318] px-4 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_2px_4px_rgba(16,24,40,0.14)] transition-all hover:from-[#343944] hover:to-[#181B22] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {savingPassword && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          Opdater adgangskode
                        </button>
                      </div>
                    </form>
                  </section>

                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                          Sprog (Oversættelse)
                        </h3>
                        <p className="mt-0.5 text-[13px] text-[#667085]">
                          Vælg hvilket sprog annonce-copy og video-scripts skal
                          oversættes til i Ad Inspect.
                        </p>
                      </div>
                      {savingLanguage ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#667085]" />
                      ) : languageSaved ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#166534]">
                          <Check className="h-3.5 w-3.5" />
                          Gemt
                        </span>
                      ) : null}
                    </div>

                    {languageError && (
                      <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12.5px] text-[#991B1B]">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{languageError}</span>
                      </div>
                    )}

                    <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                      {LANGUAGE_OPTIONS.map((option) => {
                        const selected = preferredLanguage === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() =>
                              void handleSaveLanguagePreference(option.id)
                            }
                            className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                              selected
                                ? "border-[#111318] bg-[#F9FAFB] ring-1 ring-[#111318]"
                                : "border-[#E4E7EC] bg-white hover:border-[#D0D5DD] hover:bg-[#F9FAFB]"
                            }`}
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#101828]">
                                <Languages className="h-3.5 w-3.5 text-[#475467]" />
                                {option.label}
                              </span>
                              {selected && (
                                <Check className="h-3.5 w-3.5 text-[#101828]" />
                              )}
                            </span>
                            <span className="mt-1.5 text-[11.5px] leading-relaxed text-[#667085]">
                              {option.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                      <div>
                        <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                          Aktiv session
                        </h3>
                        <p className="mt-0.5 text-[13px] text-[#667085]">
                          Logget ind som{" "}
                          <span className="font-medium text-[#344054]">
                            {profile?.email}
                          </span>
                          . Når du logger ud, kommer du direkte til
                          login-skærmen.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSignOut()}
                        disabled={signingOut}
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[#E4E7EC] bg-white px-4 text-[13px] font-semibold text-[#344054] transition-colors hover:border-[#D0D5DD] hover:bg-[#F9FAFB] hover:text-[#101828] disabled:opacity-60"
                      >
                        {signingOut ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <LogOut className="h-4 w-4" />
                        )}
                        {signingOut ? "Logger ud..." : "Log ud af Flake"}
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {/* SECTION 4: MCP & INTEGRATIONER */}
              {activeSection === "integrations" && (
                <div className="space-y-5">
                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                      Flake MCP Server
                    </h3>
                    <p className="mt-1 text-[13px] text-[#667085]">
                      Forbind Claude, ChatGPT, Gemini eller Cursor direkte til
                      dit Flake annoncebibliotek.
                    </p>

                    <div className="mt-4 space-y-3">
                      <div>
                        <p className="mb-1 text-[12px] font-medium text-[#475467]">
                          MCP Endpoint (OAuth 2.1 & Streamable HTTP)
                        </p>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 truncate rounded-[10px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2 font-mono text-[12.5px] text-[#101828]">
                            {endpoints.mcp}
                          </code>
                          <button
                            type="button"
                            onClick={() => void handleCopy("mcp", endpoints.mcp)}
                            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border border-[#E4E7EC] bg-white px-3 text-[12px] font-semibold text-[#344054] transition-colors hover:bg-[#F9FAFB]"
                          >
                            {copiedKey === "mcp" ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                                Kopieret
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Kopiér
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <p className="mb-1 text-[12px] font-medium text-[#475467]">
                          Flake Agent Playbook (SKILL.md)
                        </p>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 truncate rounded-[10px] border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2 font-mono text-[12.5px] text-[#101828]">
                            {endpoints.skill}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy("skill", endpoints.skill)
                            }
                            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border border-[#E4E7EC] bg-white px-3 text-[12px] font-semibold text-[#344054] transition-colors hover:bg-[#F9FAFB]"
                          >
                            {copiedKey === "skill" ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                                Kopieret
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Kopiér
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="overflow-hidden rounded-2xl border border-[#E6E9F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
                    <div className="border-b border-[#EAECF0] px-6 py-4">
                      <h3 className="font-display text-[15px] font-semibold text-[#101828]">
                        Tilsluttede tjenester
                      </h3>
                    </div>
                    <div className="divide-y divide-[#EAECF0]">
                      {connectorRows.map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between gap-4 px-6 py-3.5"
                        >
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold text-[#101828]">
                              {row.label}
                            </p>
                            <p className="text-[12px] text-[#667085]">
                              {row.detail}
                            </p>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
                              row.active
                                ? "border-[#D0D5DD] bg-[#F9FAFB] text-[#101828]"
                                : "border-[#EAECF0] bg-white text-[#98A2B3]"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                row.active ? "bg-[#101828]" : "bg-[#D0D5DD]"
                              }`}
                            />
                            {row.active ? "Aktiv" : "Ikke aktiv"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
