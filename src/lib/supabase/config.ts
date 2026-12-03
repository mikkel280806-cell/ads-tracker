/**
 * Public Supabase client configuration helpers for browser, Server Components,
 * Route Handlers, and Next.js 16 proxy.
 *
 * Uses static `process.env.NEXT_PUBLIC_*` property accesses so Next.js / Turbopack
 * safely inlines values into client bundles.
 */

export function getSupabasePublicUrl(): string | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  return url || null;
}

export function getSupabasePublicAnonKey(): string | null {
  const key = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ""
  ).trim();
  return key || null;
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(getSupabasePublicUrl() && getSupabasePublicAnonKey());
}

export function isAuthRequired(): boolean {
  if (!isSupabaseAuthConfigured()) {
    return false;
  }
  return process.env.NEXT_PUBLIC_REQUIRE_AUTH !== "false";
}

/**
 * Validates that a post-login `next` redirect target is a safe relative path
 * on this origin (rejects protocol-relative `//evil.com`, backslashes, and full URLs).
 */
export function sanitizeAuthNextPath(raw?: string | null): string {
  const value = (raw || "").trim();
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return "/";
  }
  return value;
}
