"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Check, CornerDownRight, Plus, Sparkle, X } from "lucide-react";
import type { Ad, Board } from "@/lib/types";
import { flattenFoldersForPicker } from "@/lib/folder-tree";
import { AiAnalysisPanel } from "./AiAnalysisPanel";

interface ReelsSaveSheetProps {
  ad: Ad;
  boards: Board[];
  newFolderName: string;
  onNewFolderNameChange: (name: string) => void;
  onCreateFolder: (e: React.FormEvent) => void;
  onToggleBoard: (adId: string, boardId: string) => void;
  onSavedToast?: (msg: string) => void;
  onClose: () => void;
}

/** Bottom sheet for saving a Reel ad into swipe-file folders or creating a new folder. */
export function ReelsSaveSheet({
  ad,
  boards,
  newFolderName,
  onNewFolderNameChange,
  onCreateFolder,
  onToggleBoard,
  onSavedToast,
  onClose,
}: ReelsSaveSheetProps) {
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up w-full rounded-t-[26px] border-t border-white/15 bg-[#0B0F1A] p-5 text-white shadow-2xl lg:max-w-[440px]"
        style={{
          paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <p className="font-display text-sm font-bold text-white">
              Gem annonce i mappe
            </p>
            <p className="text-xs text-white/60">{ad.brand_name}</p>
          </div>
          <button
            type="button"
            data-no-glass="true"
            onClick={onClose}
            aria-label="Luk gem-menu"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white"
          >
            <X className="h-4 w-4 text-white" />
          </button>
        </div>

        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
          {boards.length === 0 ? (
            <p className="py-4 text-center text-xs text-white/55">
              Opret din første mappe nedenfor for at gemme annoncen.
            </p>
          ) : (
            flattenFoldersForPicker(boards).map(({ board, depth }) => {
              const checked = ad.board_ids.includes(board.id);
              return (
                <button
                  key={board.id}
                  type="button"
                  data-no-glass="true"
                  onClick={() => {
                    onToggleBoard(ad.id, board.id);
                    if (!checked) {
                      onSavedToast?.(`Gemt i ${board.name}`);
                    }
                  }}
                  style={
                    depth > 0 ? { paddingLeft: `${14 + depth * 14}px` } : undefined
                  }
                  className={`flex w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-sm transition-colors ${
                    checked
                      ? "border-white/30 bg-white/[0.12] text-white"
                      : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-white/[0.09]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {depth > 0 && (
                      <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-white/45" />
                    )}
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: board.accent_color }}
                    />
                    <span className="truncate font-medium">{board.name}</span>
                  </span>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                      checked
                        ? "border-white bg-white text-black"
                        : "border-white/25 text-transparent"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                  </span>
                </button>
              );
            })
          )}
        </div>

        <form onSubmit={onCreateFolder} className="mt-3.5 flex gap-2">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => onNewFolderNameChange(e.target.value)}
            placeholder="Ny mappe..."
            className="flex-1 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-[16px] text-white placeholder:text-white/45 focus:border-white/35 focus:outline-none sm:text-sm"
          />
          <button
            type="submit"
            data-no-glass="true"
            className="inline-flex items-center gap-1 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-black active:scale-95"
          >
            <Plus className="h-3.5 w-3.5 text-black" />
            Opret
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}

interface ReelsAiSheetProps {
  ad: Ad;
  onUpdateAd: (adId: string, patch: Partial<Ad>) => void;
  onClose: () => void;
}

/** Slide-up AI analysis sheet ("Why this ad worked") for Shorts. */
export function ReelsAiSheet({ ad, onUpdateAd, onClose }: ReelsAiSheetProps) {
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Why this ad worked"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[26px] border-t border-[#E6E9F0] bg-[#F7F8FB] text-[#0F172A] shadow-2xl lg:max-w-[440px]"
      >
        <div className="flex justify-center pt-2.5">
          <span className="h-1 w-10 rounded-full bg-[#CBD5E1]" />
        </div>

        <div className="flex items-center justify-between border-b border-[#ECEFF5] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0027eb]/[0.08] text-[#0027eb]">
              <Sparkle className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate font-display text-[15px] font-bold text-[#0F172A]">
                Why this ad worked
              </h2>
              <p className="truncate text-[11.5px] text-[#64748B]">
                {ad.brand_name}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-no-glass="true"
            onClick={onClose}
            aria-label="Luk AI-analyse"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EEF1F6] text-[#475569] hover:bg-[#E2E6EF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          className="workspace-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-4"
          style={{
            paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
          }}
        >
          <AiAnalysisPanel ad={ad} onUpdateAd={onUpdateAd} />
        </div>
      </div>
    </div>,
    document.body
  );
}
