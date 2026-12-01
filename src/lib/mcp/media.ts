const DIRECT_CSP_HOST_SUFFIXES = [
  "r2.dev",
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

/**
 * Returns bare origin allowlist for `_meta.ui.csp.resourceDomains` in MCP Apps.
 */
export function getMcpResourceCspDomains(baseOrigin: string): string[] {
  const domains = [
    baseOrigin,
    "https://app.tryflake.com",
    "https://ads-tracker-blue.vercel.app",
    "https://pub-8b228ac67af14c78815ab11abdf17d3f.r2.dev",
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
