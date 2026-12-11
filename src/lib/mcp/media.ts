const DIRECT_CSP_HOST_SUFFIXES = [
  "r2.dev",
  "media.tryflake.com",
  "supabase.co",
  "cdn.shopify.com",
  "fbcdn.net",
  "cdninstagram.com",
  "google.com",
  "gstatic.com",
  "googleusercontent.com",
  "res.cloudinary.com",
  "cdn.sanity.io",
];

function isDirectCspHost(hostname: string, baseOrigin: string): boolean {
  const h = hostname.toLowerCase();
  try {
    const baseHost = new URL(baseOrigin).hostname.toLowerCase();
    if (h === baseHost) return true;
  } catch {
    // ignore
  }
  return DIRECT_CSP_HOST_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

/**
 * Normalizes any remote image URL so it loads reliably inside strict MCP Apps
 * sandboxed iframes: upgrades Shopify CDN to https://, keeps verified CDN domains
 * direct, and routes arbitrary merchant/brand domains through `/api/media-proxy`.
 */
export function toMcpSafeImageUrl(
  rawUrl: string | undefined | null,
  baseOrigin: string
): string | undefined {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return trimmed;
  if (trimmed.startsWith("/")) return `${baseOrigin}${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }

  if (parsed.hostname.toLowerCase() === "cdn.shopify.com" && parsed.protocol === "http:") {
    parsed.protocol = "https:";
  }

  if (parsed.protocol === "https:" && isDirectCspHost(parsed.hostname, baseOrigin)) {
    return parsed.toString();
  }

  return `${baseOrigin}/api/media-proxy?url=${encodeURIComponent(parsed.toString())}`;
}

const SKIP_FAVICON_HOSTS = [
  "facebook.com",
  "fb.com",
  "instagram.com",
  "tiktok.com",
  "tryflake.com",
];

function extractWebsiteHost(websiteUrl?: string | null): string | null {
  const raw = (websiteUrl || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || !host.includes(".")) return null;
    if (SKIP_FAVICON_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

/**
 * Resolves a permanent, CSP-safe brand logo URL. Expiring Meta/Instagram CDN
 * profile URLs (`fbcdn.net`, `cdninstagram.com`) frequently 403 after scrape,
 * so they are replaced by a permanent domain favicon (already CSP-allowlisted).
 */
export function toMcpSafeBrandLogoUrl(
  logoUrl: string | undefined | null,
  websiteUrl: string | undefined | null,
  baseOrigin: string
): string | undefined {
  const rawLogo = (logoUrl || "").trim();
  const isExpiringSocialLogo =
    rawLogo.includes("fbcdn.net") || rawLogo.includes("cdninstagram.com");

  if (rawLogo && !isExpiringSocialLogo) {
    return toMcpSafeImageUrl(rawLogo, baseOrigin);
  }

  const host = extractWebsiteHost(websiteUrl);
  if (host) {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
  }

  return rawLogo ? toMcpSafeImageUrl(rawLogo, baseOrigin) : undefined;
}

/**
 * Returns bare origin allowlist for `_meta.ui.csp.resourceDomains` in MCP Apps.
 */
export function getMcpResourceCspDomains(baseOrigin: string): string[] {
  const domains = [
    baseOrigin,
    "https://app.tryflake.com",
    "https://ads-tracker-blue.vercel.app",
    "https://pub-8b228ac67af14c78815ab11abdf17d3f.r2.dev",
    "https://media.tryflake.com",
    "https://nsiuxdczaonsaxzhlwct.supabase.co",
    "https://cdn.shopify.com",
    "https://*.fbcdn.net",
    "https://*.cdninstagram.com",
    "https://www.google.com",
    "https://*.gstatic.com",
    "https://*.googleusercontent.com",
    "https://res.cloudinary.com",
    "https://cdn.sanity.io",
  ];

  const clean = new Set<string>();
  for (const d of domains) {
    const trimmed = d.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      clean.add(trimmed);
    }
  }
  return Array.from(clean);
}
