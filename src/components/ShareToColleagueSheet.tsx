"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import {
  Check,
  Copy,
  Film,
  Loader2,
  LogIn,
  Search,
  Send,
  Share,
  Store,
  X,
} from "lucide-react";
import type { Ad, Brand, DmColleague, DmSharedSnapshot } from "@/lib/types";
import { isVideoMediaUrl } from "@/lib/url-parser";

interface ShareToColleagueSheetProps {
  open: boolean;
  onClose: () => void;
  ad?: Ad | null;
  brand?: Brand | null;
  theme?: "light" | "dark";
  onSent?: (colleagueName: string) => void;
  onExternalShare?: () => void;
  onCopyLink?: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return (name || "F").slice(0, 2).toUpperCase();
}

export function buildDmSnapshot(ad?: Ad | null, brand?: Brand | null): DmSharedSnapshot | null {
  if (ad) {
    const thumb =
      (ad.thumbnail_url && !isVideoMediaUrl(ad.thumbnail_url)
        ? ad.thumbnail_url
        : null) ||
      (ad.fallback_image_url && !isVideoMediaUrl(ad.fallback_image_url)
        ? ad.fallback_image_url
        : null) ||
      null;
    const isVideo = ad.media_type === "video" || isVideoMediaUrl(ad.media_url);
    return {
      type: "ad",
      id: ad.id,
      title:
        (ad.extracted_hook || "").trim() ||
        (ad.headline || "").trim() ||
        ad.brand_name,
      subtitle: (ad.primary_text || "").trim().slice(0, 140) || undefined,
      brand_id: ad.brand_id,
      brand_name: ad.brand_name,
      thumbnail_url: thumb,
      logo_url: ad.brand_logo_url || null,
      media_type: isVideo ? "video" : ad.media_type,
      market: ad.market,
    };
  }
  if (brand) {
    return {
      type: "brand",
      id: brand.id,
      title: brand.name,
      subtitle: brand.category || brand.website_url,
      brand_id: brand.id,
      brand_name: brand.name,
      logo_url: brand.logo_url || null,
      category: brand.category,
      market: brand.market,
      active_ads_count: brand.active_ads_count,
    };
  }
  return null;
}

export function ShareToColleagueSheet({
  open,
  onClose,
  ad,
  brand,
  theme = "light",
  onSent,
  onExternalShare,
  onCopyLink,
}: ShareToColleagueSheetProps) {
  const [colleagues, setColleagues] = useState<DmColleague[]>([]);
  const [loading, setLoading] = useState(false);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [copiedLink, setCopiedLink] = useState(false);

  const snapshot = useMemo(() => buildDmSnapshot(ad, brand), [ad, brand]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setQuery("");
      setNote("");
      setSentIds({});
      setCopiedLink(false);
      setErrorMsg(null);
      setUnauthenticated(false);
      setLoading(true);
    });

    fetch("/api/dm", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) {
          if (!cancelled) setUnauthenticated(true);
          return null;
        }
        const data = await res.json().catch(() => null);
        if (!cancelled) {
          if (res.ok && data?.ok && Array.isArray(data.colleagues)) {
            setColleagues(data.colleagues as DmColleague[]);
          } else {
            setErrorMsg(data?.error || "Kunne ikke hente kolleger.");
          }
        }
        return null;
      })
      .catch(() => {
        if (!cancelled) setErrorMsg("Netværksfejl ved hentning af team.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, ad?.id, brand?.id]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filteredColleagues = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return colleagues;
    return colleagues.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
  }, [colleagues, query]);

  const handleSend = async (colleague: DmColleague) => {
    if (!snapshot || sendingId) return;
    setSendingId(colleague.id);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/dm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientId: colleague.id,
          body: note.trim(),
          sharedAdId: snapshot.type === "ad" ? snapshot.id : undefined,
          sharedBrandId: snapshot.type === "brand" ? snapshot.id : undefined,
          sharedSnapshot: snapshot,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || "Kunne ikke sende til kollega.");
        return;
      }
      setSentIds((prev) => ({ ...prev, [colleague.id]: true }));
      onSent?.(colleague.full_name);
    } catch {
      setErrorMsg("Netværksfejl ved afsendelse.");
    } finally {
      setSendingId(null);
    }
  };

  if (!open || !snapshot || typeof document === "undefined") return null;

  const isDark = theme === "dark";

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-end justify-center bg-black/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Send til kollega"
        onClick={(e) => e.stopPropagation()}
        className={`animate-sheet-up flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[26px] border shadow-2xl sm:max-w-[430px] sm:rounded-2xl ${
          isDark
            ? "border-white/15 bg-[#12151F] text-white"
            : "border-[#E6E9F0] bg-white text-[#0F172A]"
        }`}
        style={{
          paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
        }}
      >
        {/* Drag handle on mobile */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span
            className={`h-1 w-10 rounded-full ${
              isDark ? "bg-white/25" : "bg-[#CBD5E1]"
            }`}
          />
        </div>

        {/* Header */}
        <div
          className={`flex items-center justify-between border-b px-4 py-3 ${
            isDark ? "border-white/10" : "border-[#ECEFF5]"
          }`}
        >
          <div className="flex items-center gap-2">
            <Send
              className={`h-4 w-4 ${isDark ? "text-white" : "text-[#0027eb]"}`}
            />
            <h2 className="font-display text-[15px] font-bold">
              Send til kollega
            </h2>
          </div>
          <button
            type="button"
            data-no-glass="true"
            onClick={onClose}
            aria-label="Luk deling"
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
              isDark
                ? "bg-white/[0.08] text-white/80 hover:bg-white/[0.14]"
                : "bg-[#F3F5F9] text-[#475569] hover:bg-[#E6E9F0]"
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Shared Item Preview */}
        <div className="px-4 pt-3">
          <div
            className={`flex items-center gap-3 rounded-xl border p-2.5 ${
              isDark
                ? "border-white/10 bg-white/[0.05]"
                : "border-[#ECEFF5] bg-[#FAFBFD]"
            }`}
          >
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg ${
                isDark ? "bg-white/10" : "bg-[#E6E9F0]"
              }`}
            >
              {snapshot.thumbnail_url || snapshot.logo_url ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={(snapshot.thumbnail_url || snapshot.logo_url)!}
                  alt={snapshot.title}
                  className="h-full w-full object-cover"
                />
              ) : snapshot.type === "brand" ? (
                <Store className="h-4 w-4 opacity-70" />
              ) : (
                <Film className="h-4 w-4 opacity-70" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold">
                {snapshot.brand_name || snapshot.title}
              </p>
              <p
                className={`truncate text-[11.5px] ${
                  isDark ? "text-white/60" : "text-[#64748B]"
                }`}
              >
                {snapshot.type === "brand"
                  ? snapshot.category || "Brand"
                  : snapshot.title}
              </p>
            </div>
          </div>
        </div>

        {/* Optional note + colleague search */}
        {!unauthenticated && (
          <div className="space-y-2 px-4 pt-3">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Tilføj en note (valgfri)..."
              className={`w-full rounded-xl border px-3 py-2 text-[16px] outline-none sm:text-[13px] ${
                isDark
                  ? "border-white/12 bg-white/[0.06] text-white placeholder:text-white/40 focus:border-white/30"
                  : "border-[#E6E9F0] bg-[#FAFBFD] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0027eb] focus:bg-white"
              }`}
            />

            <div
              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 ${
                isDark
                  ? "border-white/12 bg-white/[0.06]"
                  : "border-[#E6E9F0] bg-[#FAFBFD]"
              }`}
            >
              <Search
                className={`h-3.5 w-3.5 shrink-0 ${
                  isDark ? "text-white/45" : "text-[#94A3B8]"
                }`}
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Søg kollega eller medarbejder..."
                className={`min-w-0 flex-1 bg-transparent py-0.5 text-[16px] outline-none sm:text-[13px] ${
                  isDark
                    ? "text-white placeholder:text-white/40"
                    : "text-[#0F172A] placeholder:text-[#94A3B8]"
                }`}
              />
            </div>
          </div>
        )}

        {/* Colleagues List */}
        <div className="min-h-[160px] flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin opacity-60" />
            </div>
          ) : unauthenticated ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p
                className={`max-w-[260px] text-[13px] ${
                  isDark ? "text-white/70" : "text-[#64748B]"
                }`}
              >
                Log ind for at sende videoer og brands direkte til dine kolleger.
              </p>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0027eb] px-4 py-2 text-[13px] font-semibold text-white"
              >
                <LogIn className="h-3.5 w-3.5" />
                Log ind
              </Link>
            </div>
          ) : filteredColleagues.length === 0 ? (
            <p
              className={`py-8 text-center text-[13px] ${
                isDark ? "text-white/55" : "text-[#64748B]"
              }`}
            >
              Ingen kolleger fundet.
            </p>
          ) : (
            <div className="space-y-1.5">
              {filteredColleagues.map((colleague) => {
                const isSent = Boolean(sentIds[colleague.id]);
                const isSending = sendingId === colleague.id;
                return (
                  <div
                    key={colleague.id}
                    className={`flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 ${
                      isDark ? "hover:bg-white/[0.05]" : "hover:bg-[#F7F8FB]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {colleague.avatar_url ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={colleague.avatar_url}
                          alt={colleague.full_name}
                          referrerPolicy="no-referrer"
                          className="h-9 w-9 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-[12px] font-bold ${
                            isDark
                              ? "bg-white/15 text-white"
                              : "bg-[#0F172A] text-white"
                          }`}
                        >
                          {getInitials(colleague.full_name)}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-semibold">
                          {colleague.full_name}
                        </p>
                        {colleague.email && (
                          <p
                            className={`truncate text-[11.5px] ${
                              isDark ? "text-white/50" : "text-[#64748B]"
                            }`}
                          >
                            {colleague.email}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      data-no-glass="true"
                      disabled={isSending}
                      onClick={() => void handleSend(colleague)}
                      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold transition-all active:scale-95 ${
                        isSent
                          ? "bg-[#16a34a] text-white"
                          : "bg-[#0027eb] text-white hover:bg-[#0021cc]"
                      }`}
                    >
                      {isSending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isSent ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Sendt</span>
                        </>
                      ) : (
                        <span>Send</span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {errorMsg && (
            <p className="mt-2 rounded-lg bg-[#e11d48]/10 px-3 py-1.5 text-[12px] font-medium text-[#fb7185]">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Quick external share / copy link row (optional) */}
        {(onCopyLink || onExternalShare) && (
          <div
            className={`flex items-center gap-2 border-t px-4 pt-3 ${
              isDark ? "border-white/10" : "border-[#ECEFF5]"
            }`}
          >
            {onCopyLink && (
              <button
                type="button"
                data-no-glass="true"
                onClick={() => {
                  onCopyLink();
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 1800);
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 text-[12.5px] font-semibold transition-colors ${
                  isDark
                    ? "border-white/12 bg-white/[0.06] text-white hover:bg-white/[0.12]"
                    : "border-[#E6E9F0] bg-[#FAFBFD] text-[#0F172A] hover:bg-[#F3F5F9]"
                }`}
              >
                {copiedLink ? (
                  <Check className="h-3.5 w-3.5 text-[#16a34a]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedLink ? "Kopieret" : "Kopiér link"}</span>
              </button>
            )}
            {onExternalShare && (
              <button
                type="button"
                data-no-glass="true"
                onClick={onExternalShare}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 text-[12.5px] font-semibold transition-colors ${
                  isDark
                    ? "border-white/12 bg-white/[0.06] text-white hover:bg-white/[0.12]"
                    : "border-[#E6E9F0] bg-[#FAFBFD] text-[#0F172A] hover:bg-[#F3F5F9]"
                }`}
              >
                <Share className="h-3.5 w-3.5" />
                <span>Del eksternt</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
