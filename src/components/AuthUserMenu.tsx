"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { ChevronsUpDown, LogIn, LogOut, Settings } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseAuthConfigured } from "@/lib/supabase/config";
import {
  clearLoggedInClient,
  markLoggedInClient,
  markReturningUserClient,
} from "@/lib/supabase/returning";

export interface AuthUserMenuProps {
  /**
   * Visual surface style:
   * - "light" (default): compact pill/avatar button for light headers & topbars
   * - "sidebar": full-width dark profile row for the desktop Obsidian sidebar footer
   */
  variant?: "light" | "sidebar";
  /** Optional additional className on the root wrapper */
  className?: string;
}

function getUserDisplay(user: User) {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    "";
  const email = user.email || "";
  const fullName = rawName || (email ? email.split("@")[0] : "Flake-bruger");
  const avatarUrl =
    (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
    (typeof meta.picture === "string" && meta.picture.trim()) ||
    null;

  const parts = fullName.split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
      : fullName.slice(0, 2).toUpperCase() || "F";

  return { fullName, email, avatarUrl, initials };
}

export function AuthUserMenu({
  variant = "light",
  className = "",
}: AuthUserMenuProps) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [hydrated, setHydrated] = useState(() => !isSupabaseAuthConfigured());
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      return;
    }

    let active = true;

    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!active) return;
        setUser(data.user ?? null);
        if (data.user) {
          markReturningUserClient();
          markLoggedInClient();
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        setHydrated(true);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      if (session?.user) {
        markReturningUserClient();
        markLoggedInClient();
      }
      setAvatarFailed(false);
      setHydrated(true);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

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
      setUser(null);
      setMenuOpen(false);
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  // Signed-out state (or before hydration completes)
  if (!user) {
    if (variant === "sidebar") {
      return (
        <div className={className}>
          <Link
            href="/login"
            className="flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/80 ring-1 ring-white/15">
                <LogIn className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-[13px] font-semibold leading-tight text-white">
                  Log ind
                </span>
                <span className="block truncate text-[11px] leading-tight text-white/50">
                  {hydrated ? "Fortsæt med Google" : "Indlæser..."}
                </span>
              </span>
            </span>
          </Link>
        </div>
      );
    }

    return (
      <div className={`relative inline-flex ${className}`}>
        <Link
          href="/login"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E6E9F0] bg-white px-2.5 text-[12px] font-semibold text-[#0F172A] transition-colors hover:border-[#D5DCE8] hover:bg-[#F8FAFC]"
        >
          <LogIn className="h-3.5 w-3.5 text-[#0F172A]" />
          <span>Log ind</span>
        </Link>
      </div>
    );
  }

  const { fullName, email, avatarUrl, initials } = getUserDisplay(user);
  const showAvatar = Boolean(avatarUrl && !avatarFailed);

  if (variant === "sidebar") {
    return (
      <div ref={containerRef} className={`relative ${className}`}>
        <button
          type="button"
          data-no-glass="true"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={() => setMenuOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-white/[0.06]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {showAvatar ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl!}
                alt={fullName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-white/20"
              />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2A3142] font-display text-[12px] font-bold text-white ring-1 ring-white/15">
                {initials}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate font-display text-[13px] font-semibold leading-tight text-white">
                {fullName}
              </span>
              {email && (
                <span className="block truncate text-[11px] leading-tight text-white/50">
                  {email}
                </span>
              )}
            </span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-white/45" />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute bottom-full left-0 right-0 z-50 mb-2 overflow-hidden rounded-xl border border-[#E6E9F0] bg-white p-1.5 text-[#0F172A] shadow-xl"
          >
            <div className="px-2.5 py-2">
              <p className="truncate font-display text-[12.5px] font-semibold text-[#0F172A]">
                {fullName}
              </p>
              {email && (
                <p className="truncate text-[11px] text-[#64748B]">{email}</p>
              )}
            </div>
            <div className="my-1 h-px bg-[#ECEFF5]" />
            <Link
              href="/settings"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F172A] transition-colors hover:bg-[#F3F5F9]"
            >
              <Settings className="h-3.5 w-3.5 text-[#475569]" />
              <span>Profil & Indstillinger</span>
            </Link>
            <button
              type="button"
              role="menuitem"
              data-no-glass="true"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F172A] transition-colors hover:bg-[#F3F5F9] disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5 text-[#475569]" />
              <span>{signingOut ? "Logger ud..." : "Log ud"}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // Default "light" header variant
  return (
    <div ref={containerRef} className={`relative inline-flex ${className}`}>
      <button
        type="button"
        data-no-glass="true"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        title={email ? `${fullName} (${email})` : fullName}
        onClick={() => setMenuOpen((prev) => !prev)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E6E9F0] bg-white p-0.5 text-[12px] font-semibold text-[#0F172A] transition-colors hover:border-[#D5DCE8] hover:bg-[#F8FAFC] sm:w-auto sm:justify-start sm:gap-1.5 sm:py-0.5 sm:pl-0.5 sm:pr-2"
      >
        {showAvatar ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={avatarUrl!}
            alt={fullName}
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
            className="h-6.5 w-6.5 rounded-full object-cover ring-1 ring-[#E6E9F0]"
          />
        ) : (
          <span className="flex h-6.5 w-6.5 items-center justify-center rounded-full bg-[#0F172A] font-display text-[10.5px] font-semibold text-white">
            {initials}
          </span>
        )}
        <span className="hidden max-w-[112px] truncate sm:inline">
          {fullName.split(" ")[0]}
        </span>
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-xl border border-[#E6E9F0] bg-white p-1.5 text-[#0F172A] shadow-[0_16px_36px_-10px_rgba(15,23,42,0.16),0_2px_6px_rgba(15,23,42,0.06)]"
        >
          <div className="flex items-center gap-2.5 px-2.5 py-2">
            {showAvatar ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl!}
                alt={fullName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-[#E6E9F0]"
              />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0F172A] font-display text-[11.5px] font-semibold text-white">
                {initials}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate font-display text-[12.5px] font-semibold text-[#0F172A]">
                {fullName}
              </p>
              {email && (
                <p className="truncate text-[11px] text-[#64748B]">{email}</p>
              )}
            </div>
          </div>

          <div className="my-1 h-px bg-[#ECEFF5]" />

          <Link
            href="/settings"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F172A] transition-colors hover:bg-[#F3F5F9]"
          >
            <Settings className="h-3.5 w-3.5 text-[#475569]" />
            <span>Profil & Indstillinger</span>
          </Link>

          <button
            type="button"
            role="menuitem"
            data-no-glass="true"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-[#0F172A] transition-colors hover:bg-[#F3F5F9] disabled:opacity-60"
          >
            <LogOut className="h-3.5 w-3.5 text-[#475569]" />
            <span>{signingOut ? "Logger ud..." : "Log ud"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
