const DEFAULT_APP_URL = "https://app.tryflake.com";
const DEFAULT_MARKETING_URL = "https://tryflake.com";

/**
 * Safely normalizes an env-provided URL or bare hostname into an origin string
 * without trailing slash. Returns null when empty or unparseable.
 */
export function normalizeOriginUrl(raw?: string | null): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.startsWith("localhost") || trimmed.startsWith("127.")
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Canonical origin of the Flake product app (e.g. `https://app.yourdomain.com`).
 */
export function getAppUrl(): string {
  return (
    normalizeOriginUrl(process.env.NEXT_PUBLIC_APP_URL) ||
    normalizeOriginUrl(process.env.VERCEL_PROJECT_PRODUCTION_URL) ||
    DEFAULT_APP_URL
  );
}

/**
 * Canonical origin of the Framer marketing landing page on the apex domain
 * (e.g. `https://yourdomain.com`), or null if not yet configured.
 */
export function getMarketingUrl(): string | null {
  return (
    normalizeOriginUrl(process.env.NEXT_PUBLIC_MARKETING_URL) ||
    DEFAULT_MARKETING_URL
  );
}

export function getAppHostname(): string {
  try {
    return new URL(getAppUrl()).hostname.toLowerCase();
  } catch {
    return "app.tryflake.com";
  }
}

export function getMarketingHostnames(): string[] {
  const marketingOrigin = getMarketingUrl();
  if (!marketingOrigin) return [];
  try {
    const host = new URL(marketingOrigin).hostname.toLowerCase();
    const bare = host.replace(/^www\./, "");
    return Array.from(new Set([bare, `www.${bare}`]));
  } catch {
    return [];
  }
}

export function getMcpEndpointUrl(requestOrigin?: string): string {
  const base = normalizeOriginUrl(requestOrigin) || getAppUrl();
  return `${base}/mcp`;
}
