"use client";

import React, { useRef } from "react";
import { Folder, Search, Send, Store, User } from "lucide-react";
import { LiquidGlass } from "@/components/ui/glass-tab-bar-utils/liquid-glass";
import { useActiveIndicator } from "@/components/ui/glass-tab-bar-utils/use-active-indicator";

export type MobileNavTarget =
  | "shops"
  | "explore"
  | "reels"
  | "messages"
  | "folders"
  | "profile";

interface MobileBottomNavProps {
  activeView: "shops" | "explore" | "folders" | "messages" | "profile";
  reelsOpen: boolean;
  unreadDmCount?: number;
  userAvatarUrl?: string | null;
  userInitials?: string;
  onSelect: (target: MobileNavTarget) => void;
}

function ReelsIcon({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="h-[22px] w-[22px]"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="3"
        width="18"
        height="18"
        rx="5"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.85}
      />
      <path d="M3.5 8.5H20.5" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M9 3.5L7.2 8.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M15 3.5L13.2 8.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M10.2 11.75L15.1 14.5L10.2 17.25V11.75Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function MobileBottomNav({
  activeView,
  reelsOpen,
  unreadDmCount = 0,
  userAvatarUrl,
  userInitials,
  onSelect,
}: MobileBottomNavProps) {
  const currentTab: MobileNavTarget = reelsOpen ? "reels" : activeView;
  const darkMode = reelsOpen;
  const containerRef = useRef<HTMLDivElement>(null);
  const rect = useActiveIndicator(containerRef, '[aria-current="page"]');

  const items: Array<{
    id: MobileNavTarget;
    label: string;
    renderIcon: (active: boolean) => React.ReactNode;
  }> = [
    {
      id: "shops",
      label: "Shops",
      renderIcon: (active) => (
        <Store className="h-[21px] w-[21px]" strokeWidth={active ? 2.25 : 1.85} />
      ),
    },
    {
      id: "explore",
      label: "Ads",
      renderIcon: (active) => (
        <Search className="h-[21px] w-[21px]" strokeWidth={active ? 2.35 : 1.9} />
      ),
    },
    {
      id: "reels",
      label: "Shorts",
      renderIcon: (active) => <ReelsIcon active={active} />,
    },
    {
      id: "messages",
      label: "Beskeder",
      renderIcon: (active) => (
        <span className="relative inline-flex items-center justify-center">
          <Send className="h-[20px] w-[20px]" strokeWidth={active ? 2.25 : 1.85} />
          {unreadDmCount > 0 && (
            <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[#FF3040] ring-2 ring-black/20" />
          )}
        </span>
      ),
    },
    {
      id: "folders",
      label: "Folders",
      renderIcon: (active) => (
        <Folder className="h-[21px] w-[21px]" strokeWidth={active ? 2.25 : 1.85} />
      ),
    },
    {
      id: "profile",
      label: "Profil",
      renderIcon: (active) =>
        userAvatarUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={userAvatarUrl}
            alt="Profil"
            referrerPolicy="no-referrer"
            className={`h-[24px] w-[24px] rounded-full object-cover transition-all ${
              active
                ? darkMode
                  ? "ring-2 ring-white"
                  : "ring-2 ring-[#0027eb]"
                : darkMode
                  ? "ring-1 ring-white/40"
                  : "ring-1 ring-[#CBD5E1]"
            }`}
          />
        ) : userInitials ? (
          <span
            className={`flex h-[24px] w-[24px] items-center justify-center rounded-full font-display text-[10px] font-bold transition-all ${
              active
                ? "bg-[#0027eb] text-white"
                : darkMode
                  ? "bg-white/25 text-white"
                  : "bg-[#0F172A] text-white"
            }`}
          >
            {userInitials}
          </span>
        ) : (
          <User className="h-[21px] w-[21px]" strokeWidth={active ? 2.25 : 1.85} />
        ),
    },
  ];

  return (
    <div
      className={`flake-mobile-nav pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex justify-center px-3 lg:hidden ${
        darkMode ? "dark" : ""
      }`}
      style={{
        paddingBottom: "max(1.375rem, calc(env(safe-area-inset-bottom, 0px) + 10px))",
      }}
    >
      <LiquidGlass
        asChild
        className="pointer-events-auto w-full max-w-[388px] rounded-full p-1"
      >
        <nav aria-label="Hovednavigation">
          <div ref={containerRef} className="relative flex w-full items-center">
            {rect ? (
              <LiquidGlass
                aria-hidden
                shadow={false}
                bezel={14}
                tint="var(--glass-highlight)"
                className={`pointer-events-none absolute rounded-full transition-[left,width] duration-500 ease-[cubic-bezier(0.34,1.3,0.64,1)] ${
                  darkMode
                    ? "ring-1 ring-white/25"
                    : "ring-1 ring-[#0027eb]/[0.1]"
                }`}
                style={{
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                  boxShadow: darkMode
                    ? "var(--glass-rim), 0 4px 14px -2px rgba(0, 0, 0, 0.38)"
                    : "var(--glass-rim), 0 3px 10px -2px rgba(0, 39, 235, 0.14), 0 1px 3px rgba(15, 23, 42, 0.08)",
                }}
              />
            ) : null}

            {items.map((item) => {
              const active = currentTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-no-glass="true"
                  aria-label={item.label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelect(item.id)}
                  className={`relative z-10 flex h-11 flex-1 items-center justify-center rounded-full transition-[color,transform] duration-200 active:scale-90 ${
                    active
                      ? darkMode
                        ? "text-white"
                        : "text-[#0027eb]"
                      : darkMode
                        ? "text-white/75 hover:text-white"
                        : "text-(--glass-foreground) hover:text-[#0F172A]"
                  }`}
                >
                  {item.renderIcon(active)}
                </button>
              );
            })}
          </div>
        </nav>
      </LiquidGlass>
    </div>
  );
}
