"use client";

import { useSyncExternalStore } from "react";

/**
 * Brands the user follows. Stored per browser in localStorage and shared
 * between every component through useSyncExternalStore, so a follow on the
 * shop page instantly updates the "Following" feed.
 */
const STORAGE_KEY = "flake_followed_brands_v1";
const EMPTY: ReadonlySet<string> = new Set();

let cache: ReadonlySet<string> | null = null;
const listeners = new Set<() => void>();

function read(): ReadonlySet<string> {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    cache = new Set(Array.isArray(ids) ? ids.filter((v): v is string => typeof v === "string") : []);
  } catch {
    cache = new Set();
  }
  return cache;
}

function write(next: Set<string>) {
  cache = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // storage full / private mode: keep in memory
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      cache = null;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function toggleFollowBrand(brandId: string) {
  const next = new Set(read());
  if (next.has(brandId)) next.delete(brandId);
  else next.add(brandId);
  write(next);
}

export function useFollowedBrands(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
