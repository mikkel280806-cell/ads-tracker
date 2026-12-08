"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import {
  ChevronRight,
  Folder,
  Heart,
  LogIn,
  LogOut,
  Settings,
  Store,
  Terminal,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { clearLoggedInClient, markReturningUserClient } from "@/lib/supabase/returning";

interface MobileProfileViewProps {
  likedCount: number;
  foldersCount: number;
  shopsCount: number;
  mcpConfigured?: boolean;
  onOpenLikes: () => void;
  onOpenFolders: () => void;
  onOpenShops: () => void;
  onOpenMcp: () => void;
}

function getUserDisplay(user: User | null) {
  if (!user) {
    return {
      fullName: "Flake-gæst",
      email: "Ikke logget ind",
      avatarUrl: null as string | null,
      initials: "F",
    };
  }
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

export function MobileProfileView({
  likedCount,
  foldersCount,
  shopsCount,
  mcpConfigured = false,
  onOpenLikes,
  onOpenFolders,
  onOpenShops,
  onOpenMcp,
}: MobileProfileViewProps) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!active) return;
        setUser(data.user ?? null);
      })
      .catch(() => {});

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_e, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setAvatarFailed(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const { fullName, email, avatarUrl, initials } = getUserDisplay(user);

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
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="animate-view-in mx-auto max-w-lg space-y-4">
      <h1 className="font-display text-[22px] font-bold leading-tight text-[#0F172A]">
        Profil
      </h1>

      {/* User Card */}
      <div className="flex items-center gap-3.5 rounded-2xl border border-[#ECEFF5] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
        {avatarUrl && !avatarFailed ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={avatarUrl}
            alt={fullName}
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
            className="h-14 w-14 shrink-0 rounded-full object-cover ring-1 ring-[#E6E9F0]"
          />
        ) : (
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#0F172A] font-display text-[17px] font-bold text-white">
            {initials}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[17px] font-bold text-[#0F172A]">
            {fullName}
          </p>
          <p className="truncate text-[13px] text-[#64748B]">{email}</p>
        </div>
      </div>

      {/* Quick Stat Tiles */}
      <div className="grid grid-cols-3 gap-2.5">
        <button
          type="button"
          data-no-glass="true"
          onClick={onOpenLikes}
          className="flex flex-col items-start gap-1 rounded-2xl border border-[#ECEFF5] bg-white p-3.5 text-left transition-colors hover:border-[#D5DCE8] active:scale-[0.98]"
        >
          <Heart className="h-4 w-4 fill-[#e11d48] text-[#e11d48]" />
          <span className="mt-1 font-mono-num text-[18px] font-bold leading-none text-[#0F172A]">
            {likedCount}
          </span>
          <span className="text-[11.5px] font-medium text-[#64748B]">Likes</span>
        </button>

        <button
          type="button"
          data-no-glass="true"
          onClick={onOpenFolders}
          className="flex flex-col items-start gap-1 rounded-2xl border border-[#ECEFF5] bg-white p-3.5 text-left transition-colors hover:border-[#D5DCE8] active:scale-[0.98]"
        >
          <Folder className="h-4 w-4 text-[#0027eb]" />
          <span className="mt-1 font-mono-num text-[18px] font-bold leading-none text-[#0F172A]">
            {foldersCount}
          </span>
          <span className="text-[11.5px] font-medium text-[#64748B]">Folders</span>
        </button>

        <button
          type="button"
          data-no-glass="true"
          onClick={onOpenShops}
          className="flex flex-col items-start gap-1 rounded-2xl border border-[#ECEFF5] bg-white p-3.5 text-left transition-colors hover:border-[#D5DCE8] active:scale-[0.98]"
        >
          <Store className="h-4 w-4 text-[#0F172A]" />
          <span className="mt-1 font-mono-num text-[18px] font-bold leading-none text-[#0F172A]">
            {shopsCount}
          </span>
          <span className="text-[11.5px] font-medium text-[#64748B]">Shops</span>
        </button>
      </div>

      {/* Actions */}
      <div className="divide-y divide-[#ECEFF5] overflow-hidden rounded-2xl border border-[#ECEFF5] bg-white">
        <Link
          href="/settings"
          className="flex items-center justify-between px-4 py-3.5 text-[14px] font-medium text-[#0F172A] transition-colors hover:bg-[#FAFBFD]"
        >
          <span className="flex items-center gap-3">
            <Settings className="h-4.5 w-4.5 text-[#475569]" />
            <span>Profil &amp; Indstillinger</span>
          </span>
          <ChevronRight className="h-4 w-4 text-[#94A3B8]" />
        </Link>

        <button
          type="button"
          data-no-glass="true"
          onClick={onOpenMcp}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] font-medium text-[#0F172A] transition-colors hover:bg-[#FAFBFD]"
        >
          <span className="flex items-center gap-3">
            <Terminal className="h-4.5 w-4.5 text-[#475569]" />
            <span>MCP Server</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="rounded-full bg-[#F3F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
              {mcpConfigured ? "Live" : "Setup"}
            </span>
            <ChevronRight className="h-4 w-4 text-[#94A3B8]" />
          </span>
        </button>

        {user ? (
          <button
            type="button"
            data-no-glass="true"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] font-medium text-[#e11d48] transition-colors hover:bg-[#FFF1F2] disabled:opacity-60"
          >
            <span className="flex items-center gap-3">
              <LogOut className="h-4.5 w-4.5" />
              <span>{signingOut ? "Logger ud..." : "Log ud"}</span>
            </span>
          </button>
        ) : (
          <Link
            href="/login"
            className="flex items-center justify-between px-4 py-3.5 text-[14px] font-semibold text-[#0027eb] transition-colors hover:bg-[#FAFBFD]"
          >
            <span className="flex items-center gap-3">
              <LogIn className="h-4.5 w-4.5" />
              <span>Log ind</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#94A3B8]" />
          </Link>
        )}
      </div>
    </div>
  );
}
