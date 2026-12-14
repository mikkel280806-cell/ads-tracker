import { rewriteLegacyMediaHost } from "./media-host";
import { isConstrainedNetwork } from "./media-preloader";

const MAX_SINGLE_BLOB_BYTES = 18 * 1024 * 1024; // 18 MB cap per video
const MAX_TOTAL_BYTES = 60 * 1024 * 1024; // 60 MB total RAM budget
const MAX_CACHED_BLOBS = 6;

interface BufferedBlobEntry {
  blobUrl: string;
  bytes: number;
  lastUsedAt: number;
}

const blobCache = new Map<string, BufferedBlobEntry>();
const skippedLargeUrls = new Set<string>();
const listeners = new Set<() => void>();

let desiredQueue: string[] = [];
let activeFetch: { url: string; controller: AbortController } | null = null;
let bufferingEnabled = false;

function canonicalizeUrl(url?: string | null): string {
  const clean = (url || "").trim();
  if (!clean) return "";
  return rewriteLegacyMediaHost(clean);
}

function isValidVideoUrl(url: string): boolean {
  return (
    url.startsWith("http") &&
    /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)
  );
}

function notifyListeners(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

function getTotalCachedBytes(): number {
  let total = 0;
  for (const entry of blobCache.values()) {
    total += entry.bytes;
  }
  return total;
}

function evictEntry(key: string): void {
  const entry = blobCache.get(key);
  if (!entry) return;
  blobCache.delete(key);
  try {
    URL.revokeObjectURL(entry.blobUrl);
  } catch {
    // ignore revoke errors
  }
}

function enforceBudget(protectedUrls: Set<string>): void {
  while (
    blobCache.size > MAX_CACHED_BLOBS ||
    getTotalCachedBytes() > MAX_TOTAL_BYTES
  ) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [k, v] of blobCache.entries()) {
      if (protectedUrls.has(k)) continue;
      if (v.lastUsedAt < oldestTime) {
        oldestTime = v.lastUsedAt;
        oldestKey = k;
      }
    }
    if (!oldestKey) {
      // If all cached entries are protected, evict the oldest overall
      for (const [k, v] of blobCache.entries()) {
        if (v.lastUsedAt < oldestTime) {
          oldestTime = v.lastUsedAt;
          oldestKey = k;
        }
      }
    }
    if (!oldestKey) break;
    evictEntry(oldestKey);
  }
}

async function pumpQueue(): Promise<void> {
  if (typeof window === "undefined") return;
  if (!bufferingEnabled || activeFetch || isConstrainedNetwork()) return;

  while (desiredQueue.length > 0) {
    const nextUrl = desiredQueue.shift()!;
    if (
      !isValidVideoUrl(nextUrl) ||
      blobCache.has(nextUrl) ||
      skippedLargeUrls.has(nextUrl)
    ) {
      continue;
    }

    const controller = new AbortController();
    activeFetch = { url: nextUrl, controller };

    try {
      const res = await fetch(nextUrl, {
        signal: controller.signal,
        credentials: "omit",
        mode: "cors",
      });

      if (!res.ok) {
        continue;
      }

      const contentLengthHeader = res.headers.get("content-length");
      const declaredBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_SINGLE_BLOB_BYTES) {
        skippedLargeUrls.add(nextUrl);
        // Read up to ~512 KB to warm Cloudflare edge POP, then abort cleanly
        if (res.body) {
          const reader = res.body.getReader();
          let readBytes = 0;
          try {
            while (readBytes < 524_288) {
              const { done, value } = await reader.read();
              if (done || !value) break;
              readBytes += value.byteLength;
            }
          } catch {
            // ignore reader abort
          } finally {
            try {
              await reader.cancel();
            } catch {
              // ignore cancel
            }
          }
        }
        controller.abort();
        continue;
      }

      const blob = await res.blob();
      if (controller.signal.aborted) {
        continue;
      }

      if (blob.size <= 0 || blob.size > MAX_SINGLE_BLOB_BYTES) {
        if (blob.size > MAX_SINGLE_BLOB_BYTES) {
          skippedLargeUrls.add(nextUrl);
        }
        continue;
      }

      const protectedSet = new Set(desiredQueue.slice(0, 2));
      protectedSet.add(nextUrl);
      enforceBudget(protectedSet);

      const blobUrl = URL.createObjectURL(blob);
      blobCache.set(nextUrl, {
        blobUrl,
        bytes: blob.size,
        lastUsedAt: Date.now(),
      });
      notifyListeners();
    } catch {
      // Aborted or network error; move on cleanly
    } finally {
      if (activeFetch?.controller === controller) {
        activeFetch = null;
      }
    }

    if (!bufferingEnabled || isConstrainedNetwork()) break;
  }
}

export function getBufferedVideoUrl(url?: string | null): string | null {
  const key = canonicalizeUrl(url);
  if (!key) return null;
  const entry = blobCache.get(key);
  if (!entry) return null;
  entry.lastUsedAt = Date.now();
  return entry.blobUrl;
}

export function isVideoBlobBuffered(url?: string | null): boolean {
  const key = canonicalizeUrl(url);
  return Boolean(key && blobCache.has(key));
}

export function subscribeVideoBuffer(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function abortVideoBufferFetch(url?: string | null): void {
  const key = canonicalizeUrl(url);
  if (!key) return;
  if (activeFetch && activeFetch.url === key) {
    activeFetch.controller.abort();
    activeFetch = null;
    void pumpQueue();
  }
}

export function syncReelsVideoBuffer(
  keepUrls: string[],
  prefetchOrder: string[],
  enabled = true
): void {
  if (typeof window === "undefined") return;
  bufferingEnabled = enabled;

  const keepSet = new Set(
    keepUrls.map(canonicalizeUrl).filter((u) => Boolean(u))
  );

  let evictedAny = false;
  for (const key of Array.from(blobCache.keys())) {
    if (!keepSet.has(key)) {
      evictEntry(key);
      evictedAny = true;
    }
  }

  const protectedSet = new Set(
    prefetchOrder.slice(0, 2).map(canonicalizeUrl).filter(Boolean)
  );
  enforceBudget(protectedSet);

  desiredQueue = prefetchOrder
    .map(canonicalizeUrl)
    .filter(
      (u, idx, arr) =>
        u &&
        arr.indexOf(u) === idx &&
        isValidVideoUrl(u) &&
        !blobCache.has(u) &&
        !skippedLargeUrls.has(u)
    );

  if (activeFetch && !keepSet.has(activeFetch.url)) {
    activeFetch.controller.abort();
    activeFetch = null;
  }

  if (evictedAny) {
    notifyListeners();
  }

  if (enabled && !isConstrainedNetwork()) {
    void pumpQueue();
  }
}

export function prewarmReelsVideoBlobs(urls: string[]): void {
  const clean = urls.map(canonicalizeUrl).filter(isValidVideoUrl).slice(0, 3);
  if (clean.length === 0) return;
  syncReelsVideoBuffer(clean, clean, true);
}

export function clearReelsVideoBuffer(): void {
  bufferingEnabled = false;
  desiredQueue = [];
  if (activeFetch) {
    activeFetch.controller.abort();
    activeFetch = null;
  }
  for (const key of Array.from(blobCache.keys())) {
    evictEntry(key);
  }
  notifyListeners();
}
