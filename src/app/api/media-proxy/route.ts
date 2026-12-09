import { connection } from "next/server";
import { createPresignedR2GetUrl, extractAllowedR2Key } from "@/lib/r2-presign";

export const maxDuration = 30;

const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB cap

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".localhost")
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  // IPv4-mapped IPv6 and IPv6 private/link-local prefixes
  if (h.includes("::ffff:") || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:")) {
    return true;
  }

  return false;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;

async function fetchWithSafeRedirects(
  initialUrl: URL,
  signal: AbortSignal
): Promise<Response | { blocked: true; reason: string; status: number }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (
      (currentUrl.protocol !== "http:" && currentUrl.protocol !== "https:") ||
      isBlockedHostname(currentUrl.hostname)
    ) {
      return { blocked: true, reason: "Blocked destination host", status: 400 };
    }

    const res = await fetch(currentUrl.toString(), {
      signal,
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      },
    });

    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get("location");
      if (!location) {
        return { blocked: true, reason: "Invalid redirect without location", status: 502 };
      }
      if (hop === MAX_REDIRECTS) {
        return { blocked: true, reason: "Too many redirects", status: 502 };
      }
      try {
        currentUrl = new URL(location, currentUrl);
      } catch {
        return { blocked: true, reason: "Invalid redirect URL", status: 400 };
      }
      continue;
    }

    return res;
  }

  return { blocked: true, reason: "Too many redirects", status: 502 };
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
    },
  });
}

export async function GET(request: Request) {
  await connection();
  const reqUrl = new URL(request.url);
  const rawTarget = (reqUrl.searchParams.get("url") || "").trim();

  if (!rawTarget) {
    return new Response("Missing url parameter", { status: 400 });
  }

  const r2Key = extractAllowedR2Key(rawTarget);
  const presignedR2 = r2Key ? createPresignedR2GetUrl(r2Key, 300) : null;
  let targetUrl = rawTarget;
  if (presignedR2) {
    targetUrl = presignedR2;
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return new Response("Invalid url parameter", { status: 400 });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return new Response("Unsupported protocol", { status: 400 });
  }

  if (isBlockedHostname(parsed.hostname)) {
    return new Response("Blocked destination host", { status: 400 });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const upstream = await fetchWithSafeRedirects(parsed, controller.signal);
    if ("blocked" in upstream) {
      return new Response(upstream.reason, { status: upstream.status });
    }

    if (!upstream.ok) {
      return new Response(`Upstream error (${upstream.status})`, { status: 502 });
    }

    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    if (!contentType.startsWith("image/") && !contentType.includes("icon")) {
      return new Response("Upstream did not return an image", { status: 415 });
    }

    const declaredLength = Number(upstream.headers.get("content-length") || 0);
    if (declaredLength > MAX_IMAGE_BYTES) {
      return new Response("Image too large", { status: 413 });
    }

    const buf = await upstream.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) {
      return new Response("Invalid image size", { status: 413 });
    }

    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType.split(";")[0] || "image/png",
        "Cache-Control":
          "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return new Response("Failed to fetch upstream image", { status: 504 });
  } finally {
    clearTimeout(timer);
  }
}
