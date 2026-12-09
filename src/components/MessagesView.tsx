"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronRight,
  Film,
  Loader2,
  LogIn,
  MessageCircle,
  Play,
  Plus,
  Search,
  Send,
  Store,
  X,
} from "lucide-react";
import type {
  Ad,
  Brand,
  DmColleague,
  DmConversationSummary,
  DmMessage,
  DmSharedSnapshot,
} from "@/lib/types";
import { isVideoMediaUrl } from "@/lib/url-parser";
import { buildDmSnapshot } from "./ShareToColleagueSheet";

interface MessagesViewProps {
  ads: Ad[];
  brands: Brand[];
  onOpenAd: (ad: Ad) => void;
  onOpenShop: (brandId: string) => void;
  onUnreadCountChange?: (count: number) => void;
  onToast?: (msg: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return (name || "F").slice(0, 2).toUpperCase();
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "Nu";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}t`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(iso).toLocaleDateString("da-DK", {
    day: "numeric",
    month: "short",
  });
}

function formatLastMessagePreview(msg: DmMessage | null): string {
  if (!msg) return "Start en samtale";
  if (msg.body.trim()) return msg.body.trim();
  if (msg.shared_snapshot?.type === "brand" || msg.shared_brand_id) {
    return `Delte brand · ${msg.shared_snapshot?.brand_name || msg.shared_snapshot?.title || "Shop"}`;
  }
  if (msg.shared_snapshot?.type === "ad" || msg.shared_ad_id) {
    return `Delte en video · ${msg.shared_snapshot?.brand_name || "Ad"}`;
  }
  return "Ny besked";
}

function buildFallbackAdFromSnapshot(
  snapshot: DmSharedSnapshot,
  adId: string
): Ad {
  return {
    id: adId,
    brand_id: snapshot.brand_id || "brand-shared",
    brand_name: snapshot.brand_name || snapshot.title || "Delt annonce",
    brand_handle: `@${(snapshot.brand_name || "brand").toLowerCase().replace(/[^a-z0-9]/g, "")}`,
    brand_avatar_initials: getInitials(snapshot.brand_name || "AD"),
    brand_avatar_color: "#0F172A",
    brand_logo_url: snapshot.logo_url || undefined,
    market: snapshot.market || "US",
    source_type: "meta_ad_library",
    source_url: "",
    media_type: snapshot.media_type || "video",
    media_url: snapshot.thumbnail_url || "",
    thumbnail_url: snapshot.thumbnail_url || "",
    aspect_ratio: "9:16",
    primary_text: snapshot.subtitle || snapshot.title,
    extracted_hook: snapshot.title,
    headline: snapshot.title,
    cta_text: "Shop now",
    landing_page_url: "",
    is_active: true,
    started_running_at: new Date().toISOString(),
    platforms: ["Instagram", "Facebook"],
    status: "ready",
    tags: [],
    board_ids: [],
    user_notes: "",
    is_favorite: false,
    created_at: new Date().toISOString(),
  };
}

export function MessagesView({
  ads,
  brands,
  onOpenAd,
  onOpenShop,
  onUnreadCountChange,
  onToast,
}: MessagesViewProps) {
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<DmConversationSummary[]>([]);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [inboxQuery, setInboxQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  // Attachment Picker state ("Videoer" or "Brands")
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<"videos" | "brands">("videos");
  const [pickerQuery, setPickerQuery] = useState("");

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const adsById = useMemo(() => new Map(ads.map((a) => [a.id, a])), [ads]);

  const markPeerRead = useCallback(
    async (peerId: string) => {
      try {
        await fetch("/api/dm", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ peerId }),
        });
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.colleague.id === peerId ? { ...c, unread_count: 0 } : c
          );
          onUnreadCountChange?.(
            next.reduce((acc, c) => acc + c.unread_count, 0)
          );
          return next;
        });
      } catch {
        // ignore
      }
    },
    [onUnreadCountChange]
  );

  const loadInbox = useCallback(
    async (peerId?: string | null, silent = false) => {
      if (!silent) {
        if (peerId) setThreadLoading(true);
        else setLoading(true);
      }

      try {
        const url = peerId
          ? `/api/dm?peerId=${encodeURIComponent(peerId)}`
          : "/api/dm";
        const res = await fetch(url, { cache: "no-store" });
        if (res.status === 401) {
          setUnauthenticated(true);
          return;
        }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) return;

        setUnauthenticated(false);
        if (data.currentUserId) setCurrentUserId(data.currentUserId);
        if (Array.isArray(data.conversations)) {
          setConversations(data.conversations as DmConversationSummary[]);
        }
        if (typeof data.unreadTotal === "number") {
          onUnreadCountChange?.(data.unreadTotal);
        }
        if (peerId && Array.isArray(data.messages)) {
          setMessages(data.messages as DmMessage[]);
          const hasUnreadIncoming = (data.messages as DmMessage[]).some(
            (m) =>
              m.sender_id === peerId &&
              m.recipient_id === data.currentUserId &&
              !m.read_at
          );
          if (hasUnreadIncoming) {
            void markPeerRead(peerId);
          }
        }
      } finally {
        setLoading(false);
        setThreadLoading(false);
      }
    },
    [markPeerRead, onUnreadCountChange]
  );

  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      void loadInbox(selectedPeerId, false);
    }, 0);
    const timer = window.setInterval(() => {
      void loadInbox(selectedPeerId, true);
    }, 8000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(timer);
    };
  }, [loadInbox, selectedPeerId]);

  useEffect(() => {
    if (messages.length > 0) {
      threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, selectedPeerId]);

  const selectedColleague: DmColleague | null = useMemo(() => {
    if (!selectedPeerId) return null;
    return (
      conversations.find((c) => c.colleague.id === selectedPeerId)?.colleague ||
      null
    );
  }, [conversations, selectedPeerId]);

  const filteredConversations = useMemo(() => {
    const q = inboxQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.colleague.full_name.toLowerCase().includes(q) ||
        c.colleague.email.toLowerCase().includes(q)
    );
  }, [conversations, inboxQuery]);

  const activeThreads = useMemo(
    () => filteredConversations.filter((c) => c.last_message !== null),
    [filteredConversations]
  );
  const idleColleagues = useMemo(
    () => filteredConversations.filter((c) => c.last_message === null),
    [filteredConversations]
  );

  const pickerVideos = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return ads
      .filter(
        (ad) =>
          (ad.media_type === "video" || isVideoMediaUrl(ad.media_url)) &&
          (!q ||
            ad.brand_name.toLowerCase().includes(q) ||
            (ad.extracted_hook || "").toLowerCase().includes(q) ||
            (ad.headline || "").toLowerCase().includes(q))
      )
      .slice(0, 30);
  }, [ads, pickerQuery]);

  const pickerBrands = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return brands
      .filter(
        (b) =>
          !q ||
          b.name.toLowerCase().includes(q) ||
          (b.category || "").toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [brands, pickerQuery]);

  const sendDm = async (payload: {
    body?: string;
    ad?: Ad;
    brand?: Brand;
  }) => {
    if (!selectedPeerId || sending) return;
    const text = (payload.body || "").trim();
    const snapshot = buildDmSnapshot(payload.ad, payload.brand);
    if (!text && !snapshot) return;

    setSending(true);
    try {
      const res = await fetch("/api/dm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientId: selectedPeerId,
          body: text,
          sharedAdId: snapshot?.type === "ad" ? snapshot.id : undefined,
          sharedBrandId: snapshot?.type === "brand" ? snapshot.id : undefined,
          sharedSnapshot: snapshot,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.message) {
        onToast?.(data?.error || "Kunne ikke sende besked");
        return;
      }
      const created = data.message as DmMessage;
      setMessages((prev) => [...prev, created]);
      setDraft("");
      setPickerOpen(false);
      void loadInbox(selectedPeerId, true);
    } finally {
      setSending(false);
    }
  };

  const handleOpenSharedCard = (msg: DmMessage) => {
    const snap = msg.shared_snapshot;
    if (snap?.type === "brand" || (!msg.shared_ad_id && msg.shared_brand_id)) {
      const targetBrandId = snap?.brand_id || snap?.id || msg.shared_brand_id;
      if (targetBrandId) onOpenShop(targetBrandId);
      return;
    }
    const targetAdId = snap?.id || msg.shared_ad_id;
    if (!targetAdId) return;
    const localAd = adsById.get(targetAdId);
    if (localAd) {
      onOpenAd(localAd);
    } else if (snap) {
      onOpenAd(buildFallbackAdFromSnapshot(snap, targetAdId));
    }
  };

  if (unauthenticated) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#ECEFF5] bg-white px-6 py-16 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F3F5F9] text-[#0F172A]">
          <MessageCircle className="h-5 w-5" />
        </span>
        <h2 className="font-display text-[17px] font-bold text-[#0F172A]">
          Log ind for at skrive med dit team
        </h2>
        <p className="max-w-[300px] text-[13px] text-[#64748B]">
          Del videoer, vindende annoncer og brands direkte med kolleger og medarbejdere.
        </p>
        <Link
          href="/login"
          className="adtrack-btn-primary mt-1 inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white"
        >
          <LogIn className="h-4 w-4" />
          Log ind
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-160px)] min-h-[460px] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#ECEFF5] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] lg:h-[calc(100dvh-48px)] lg:grid lg:grid-cols-[320px_1fr]">
      {/* LEFT PANE: INBOX & TEAM LIST */}
      <div
        className={`flex min-h-0 flex-col border-[#ECEFF5] lg:border-r ${
          selectedPeerId ? "hidden lg:flex" : "flex flex-1"
        }`}
      >
        <div className="space-y-3 border-b border-[#ECEFF5] px-4 py-3.5">
          <div className="flex items-center justify-between">
            <h1 className="font-display text-[20px] font-bold tracking-tight text-[#0F172A]">
              Beskeder
            </h1>
            <span className="rounded-full bg-[#F3F5F9] px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-[#475569]">
              {conversations.length} kolleger
            </span>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-[#E6E9F0] bg-[#FAFBFD] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
            <input
              type="search"
              value={inboxQuery}
              onChange={(e) => setInboxQuery(e.target.value)}
              placeholder="Søg kollega..."
              className="min-w-0 flex-1 bg-transparent py-0.5 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="flex items-center justify-center py-14">
              <Loader2 className="h-5 w-5 animate-spin text-[#94A3B8]" />
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <p className="text-[13px] font-semibold text-[#0F172A]">
                Ingen kolleger endnu
              </p>
              <p className="mt-1 text-[12px] text-[#64748B]">
                Når teammedlemmer logger ind i Flake, dukker de automatisk op her.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {activeThreads.length > 0 && (
                <div className="space-y-0.5">
                  {activeThreads.map(({ colleague, last_message, unread_count }) => {
                    const isSelected = selectedPeerId === colleague.id;
                    return (
                      <button
                        key={colleague.id}
                        type="button"
                        data-no-glass="true"
                        onClick={() => setSelectedPeerId(colleague.id)}
                        className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors ${
                          isSelected
                            ? "bg-[#F3F5F9]"
                            : "hover:bg-[#FAFBFD]"
                        }`}
                      >
                        {colleague.avatar_url ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={colleague.avatar_url}
                            alt={colleague.full_name}
                            referrerPolicy="no-referrer"
                            className="h-11 w-11 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0F172A] font-display text-[13px] font-bold text-white">
                            {getInitials(colleague.full_name)}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`truncate text-[13.5px] ${
                                unread_count > 0
                                  ? "font-bold text-[#0F172A]"
                                  : "font-semibold text-[#0F172A]"
                              }`}
                            >
                              {colleague.full_name}
                            </span>
                            {last_message && (
                              <span className="shrink-0 font-mono-num text-[11px] text-[#94A3B8]">
                                {formatRelativeTime(last_message.created_at)}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p
                              className={`truncate text-[12px] ${
                                unread_count > 0
                                  ? "font-semibold text-[#0F172A]"
                                  : "text-[#64748B]"
                              }`}
                            >
                              {formatLastMessagePreview(last_message)}
                            </p>
                            {unread_count > 0 && (
                              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#0027eb]" />
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {idleColleagues.length > 0 && (
                <div>
                  <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#94A3B8]">
                    Team &amp; Kolleger
                  </p>
                  <div className="space-y-0.5">
                    {idleColleagues.map(({ colleague }) => {
                      const isSelected = selectedPeerId === colleague.id;
                      return (
                        <button
                          key={colleague.id}
                          type="button"
                          data-no-glass="true"
                          onClick={() => setSelectedPeerId(colleague.id)}
                          className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            isSelected
                              ? "bg-[#F3F5F9]"
                              : "hover:bg-[#FAFBFD]"
                          }`}
                        >
                          {colleague.avatar_url ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={colleague.avatar_url}
                              alt={colleague.full_name}
                              referrerPolicy="no-referrer"
                              className="h-10 w-10 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F172A] font-display text-[12px] font-bold text-white">
                              {getInitials(colleague.full_name)}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13.5px] font-semibold text-[#0F172A]">
                              {colleague.full_name}
                            </p>
                            {colleague.email && (
                              <p className="truncate text-[11.5px] text-[#64748B]">
                                {colleague.email}
                              </p>
                            )}
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-[#CBD5E1]" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT PANE: ACTIVE CHAT THREAD */}
      <div
        className={`relative flex min-h-0 flex-col bg-white ${
          selectedPeerId ? "flex flex-1" : "hidden lg:flex"
        }`}
      >
        {selectedColleague ? (
          <>
            {/* Thread Header */}
            <div className="flex items-center gap-3 border-b border-[#ECEFF5] px-4 py-3">
              <button
                type="button"
                data-no-glass="true"
                onClick={() => {
                  setSelectedPeerId(null);
                  setPickerOpen(false);
                }}
                aria-label="Tilbage til indbakke"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#0F172A] hover:bg-[#F3F5F9] lg:hidden"
              >
                <ArrowLeft className="h-4.5 w-4.5" />
              </button>

              {selectedColleague.avatar_url ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={selectedColleague.avatar_url}
                  alt={selectedColleague.full_name}
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F172A] font-display text-[12px] font-bold text-white">
                  {getInitials(selectedColleague.full_name)}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate font-display text-[14px] font-bold text-[#0F172A]">
                  {selectedColleague.full_name}
                </p>
                {selectedColleague.email && (
                  <p className="truncate text-[11.5px] text-[#64748B]">
                    {selectedColleague.email}
                  </p>
                )}
              </div>
            </div>

            {/* Message History */}
            <div className="workspace-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              {threadLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-5 w-5 animate-spin text-[#94A3B8]" />
                </div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <p className="font-display text-[14px] font-semibold text-[#0F172A]">
                    Ingen beskeder endnu
                  </p>
                  <p className="max-w-[260px] text-[12px] text-[#64748B]">
                    Tryk på + for at dele en video eller et brand med{" "}
                    {selectedColleague.full_name}.
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.sender_id === currentUserId;
                  const snap = msg.shared_snapshot;
                  const hasAttachment = Boolean(
                    snap || msg.shared_ad_id || msg.shared_brand_id
                  );

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        isMine ? "items-end" : "items-start"
                      }`}
                    >
                      {hasAttachment && (
                        <button
                          type="button"
                          data-no-glass="true"
                          onClick={() => handleOpenSharedCard(msg)}
                          className={`group mb-1 w-full max-w-[248px] overflow-hidden rounded-2xl border text-left transition-transform active:scale-[0.98] ${
                            isMine
                              ? "border-[#E2E6EF] bg-[#FAFBFD]"
                              : "border-[#E6E9F0] bg-white"
                          }`}
                        >
                          {snap?.type === "brand" ||
                          (!snap && msg.shared_brand_id) ? (
                            <div className="flex items-center gap-3 p-3">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#ECEFF5] bg-white">
                                {snap?.logo_url ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={snap.logo_url}
                                    alt={snap.title}
                                    className="h-full w-full object-contain p-px"
                                  />
                                ) : (
                                  <Store className="h-4 w-4 text-[#475569]" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-display text-[13px] font-bold text-[#0F172A]">
                                  {snap?.brand_name || snap?.title || "Brand"}
                                </p>
                                <p className="truncate text-[11.5px] text-[#64748B]">
                                  {snap?.category || snap?.subtitle || "Se shop-analyse"}
                                </p>
                              </div>
                              <ChevronRight className="h-4 w-4 shrink-0 text-[#94A3B8]" />
                            </div>
                          ) : (
                            <div>
                              <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#0F172A]">
                                {snap?.thumbnail_url ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={snap.thumbnail_url}
                                    alt={snap.title}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center text-white/60">
                                    <Film className="h-7 w-7" />
                                  </div>
                                )}
                                <span className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md">
                                  <Play className="h-3.5 w-3.5 fill-white" />
                                </span>
                                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-3 pt-8">
                                  <p className="truncate text-[12px] font-bold text-white">
                                    {snap?.brand_name || "Annonce"}
                                  </p>
                                  {snap?.title && (
                                    <p className="line-clamp-2 text-[11px] leading-snug text-white/85">
                                      {snap.title}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </button>
                      )}

                      {msg.body.trim() && (
                        <div
                          className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed ${
                            isMine
                              ? "rounded-br-md bg-[#0027eb] text-white"
                              : "rounded-bl-md bg-[#F3F5F9] text-[#0F172A]"
                          }`}
                        >
                          {msg.body}
                        </div>
                      )}

                      <span className="mt-1 px-1 font-mono-num text-[10px] text-[#94A3B8]">
                        {formatRelativeTime(msg.created_at)}
                      </span>
                    </div>
                  );
                })
              )}
              <div ref={threadEndRef} />
            </div>

            {/* Video / Brand Attachment Picker Drawer */}
            {pickerOpen && (
              <div className="border-t border-[#ECEFF5] bg-[#FAFBFD] p-3">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl bg-[#E6E9F0]/70 p-0.5 text-[12px] font-semibold">
                    <button
                      type="button"
                      data-no-glass="true"
                      onClick={() => setPickerTab("videos")}
                      className={`rounded-lg px-3 py-1 transition-colors ${
                        pickerTab === "videos"
                          ? "bg-white text-[#0F172A] shadow-xs"
                          : "text-[#64748B]"
                      }`}
                    >
                      Videoer
                    </button>
                    <button
                      type="button"
                      data-no-glass="true"
                      onClick={() => setPickerTab("brands")}
                      className={`rounded-lg px-3 py-1 transition-colors ${
                        pickerTab === "brands"
                          ? "bg-white text-[#0F172A] shadow-xs"
                          : "text-[#64748B]"
                      }`}
                    >
                      Brands
                    </button>
                  </div>

                  <button
                    type="button"
                    data-no-glass="true"
                    onClick={() => setPickerOpen(false)}
                    aria-label="Luk vedhæftning"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#64748B] hover:bg-[#E6E9F0]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <input
                  type="search"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder={
                    pickerTab === "videos" ? "Søg video..." : "Søg brand..."
                  }
                  className="mb-2.5 w-full rounded-xl border border-[#E6E9F0] bg-white px-3 py-1.5 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8] sm:text-[12.5px]"
                />

                <div className="max-h-44 space-y-1 overflow-y-auto">
                  {pickerTab === "videos" ? (
                    pickerVideos.map((adItem) => (
                      <button
                        key={adItem.id}
                        type="button"
                        data-no-glass="true"
                        onClick={() => void sendDm({ ad: adItem, body: draft })}
                        className="flex w-full items-center justify-between gap-2.5 rounded-xl bg-white p-2 text-left transition-colors hover:bg-[#F3F5F9]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {adItem.thumbnail_url && !isVideoMediaUrl(adItem.thumbnail_url) ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={adItem.thumbnail_url}
                              alt={adItem.brand_name}
                              className="h-9 w-9 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F172A] text-white">
                              <Film className="h-4 w-4" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-[12.5px] font-semibold text-[#0F172A]">
                              {adItem.brand_name}
                            </p>
                            <p className="truncate text-[11px] text-[#64748B]">
                              {adItem.extracted_hook || adItem.headline || "Video ad"}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#0027eb] px-2.5 py-1 text-[11px] font-semibold text-white">
                          Send
                        </span>
                      </button>
                    ))
                  ) : (
                    pickerBrands.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        data-no-glass="true"
                        onClick={() => void sendDm({ brand: b, body: draft })}
                        className="flex w-full items-center justify-between gap-2.5 rounded-xl bg-white p-2 text-left transition-colors hover:bg-[#F3F5F9]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {b.logo_url && !b.logo_url.startsWith("data:,") ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={b.logo_url}
                              alt={b.name}
                              className="h-9 w-9 shrink-0 rounded-lg object-contain p-px"
                            />
                          ) : (
                            <span
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white"
                              style={{ backgroundColor: b.avatar_color || "#0F172A" }}
                            >
                              {b.avatar_initials.slice(0, 2)}
                            </span>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-[12.5px] font-semibold text-[#0F172A]">
                              {b.name}
                            </p>
                            <p className="truncate text-[11px] text-[#64748B]">
                              {b.category}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#0027eb] px-2.5 py-1 text-[11px] font-semibold text-white">
                          Send
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Message Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendDm({ body: draft });
              }}
              className="flex items-center gap-2 border-t border-[#ECEFF5] px-3 py-2.5"
            >
              <button
                type="button"
                data-no-glass="true"
                onClick={() => setPickerOpen((v) => !v)}
                aria-label="Del video eller brand"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                  pickerOpen
                    ? "bg-[#0027eb] text-white"
                    : "bg-[#F3F5F9] text-[#0F172A] hover:bg-[#E6E9F0]"
                }`}
              >
                <Plus className="h-4.5 w-4.5" />
              </button>

              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Skriv besked..."
                className="min-w-0 flex-1 rounded-full border border-[#E6E9F0] bg-[#FAFBFD] px-3.5 py-2 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8] focus:border-[#0027eb] focus:bg-white sm:text-[13.5px]"
              />

              <button
                type="submit"
                data-no-glass="true"
                disabled={sending || !draft.trim()}
                aria-label="Send besked"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0027eb] text-white transition-transform active:scale-95 disabled:opacity-40"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F3F5F9] text-[#0F172A]">
              <Send className="h-5 w-5" />
            </span>
            <p className="font-display text-[15px] font-bold text-[#0F172A]">
              Dine beskeder
            </p>
            <p className="max-w-[260px] text-[12.5px] text-[#64748B]">
              Vælg en kollega til venstre for at dele videoer eller brands.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
