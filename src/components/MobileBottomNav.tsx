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
        <Store className="h-[20px] w-[20px]" strokeWidth={active ? 2.2 : 1.8} />
      ),
    },
    {
      id: "explore",
      label: "Ads",
      renderIcon: (active) => (
        <Search className="h-[20px] w-[20px]" strokeWidth={active ? 2.25 : 1.8} />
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
          <Send className="h-[19px] w-[19px]" strokeWidth={active ? 2.2 : 1.8} />
          {unreadDmCount > 0 && (
            <span
              className={`absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[#FF3040] ring-2 ${
                darkMode ? "ring-black/40" : "ring-white/40"
              }`}
            />
          )}
        </span>
      ),
    },
    {
      id: "folders",
      label: "Folders",
      renderIcon: (active) => (
        <Folder className="h-[20px] w-[20px]" strokeWidth={active ? 2.2 : 1.8} />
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
            className={`h-[23px] w-[23px] rounded-full object-cover transition-all ${
              active
                ? darkMode
                  ? "ring-[1.75px] ring-white"
                  : "ring-[1.75px] ring-[#0027eb]"
                : darkMode
                  ? "ring-1 ring-white/30"
                  : "ring-1 ring-[#0F172A]/25"
            }`}
          />
        ) : userInitials ? (
          <span
            className={`flex h-[23px] w-[23px] items-center justify-center rounded-full font-display text-[10px] font-bold text-white transition-all ${
              active
                ? "bg-[#0027eb]"
                : darkMode
                  ? "bg-white/20"
                  : "bg-[#0F172A]/85"
            }`}
          >
            {userInitials}
          </span>
        ) : (
          <User className="h-[20px] w-[20px]" strokeWidth={active ? 2.2 : 1.8} />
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
        tint={darkMode ? "rgba(16, 18, 24, 0.24)" : "rgba(15, 23, 42, 0.08)"}
        className="pointer-events-auto w-full max-w-[356px] rounded-full p-[5px]"
        style={{
          boxShadow: darkMode
            ? "inset 0 1px 0 rgba(255, 255, 255, 0.26), inset 0 -0.5px 0 rgba(255, 255, 255, 0.10), inset 0 0 0 0.75px rgba(255, 255, 255, 0.15), 0 12px 32px -8px rgba(0, 0, 0, 0.45)"
            : "inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 -1px 0 rgba(15, 23, 42, 0.10), inset 0 0 0 0.75px rgba(15, 23, 42, 0.12), 0 10px 28px -8px rgba(15, 23, 42, 0.20)",
        }}
      >
        <nav aria-label="Hovednavigation">
          <div ref={containerRef} className="relative flex w-full items-center">
            {rect ? (
              <LiquidGlass
                aria-hidden
                shadow={false}
                sheen={false}
                bezel={14}
                tint={darkMode ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.09)"}
                className={`pointer-events-none absolute rounded-full ring-1 transition-[left,width] duration-400 ease-[cubic-bezier(0.32,1.25,0.64,1)] ${
                  darkMode ? "ring-white/[0.16]" : "ring-[#0F172A]/[0.08]"
                }`}
                style={{
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                  boxShadow: darkMode
                    ? "inset 0 1px 0 rgba(255, 255, 255, 0.30), inset 0 -0.5px 0 rgba(0, 0, 0, 0.18)"
                    : "inset 0 1px 0 rgba(255, 255, 255, 0.45), inset 0 -0.5px 0 rgba(15, 23, 42, 0.10)",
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
                  className={`relative z-10 flex h-[42px] flex-1 items-center justify-center rounded-full transition-[color,transform] duration-200 active:scale-90 ${
                    active
                      ? darkMode
                        ? "text-white"
                        : "text-[#0027eb]"
                      : darkMode
                        ? "text-white/65 hover:text-white"
                        : "text-[#0F172A]/65 hover:text-[#0F172A]"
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
