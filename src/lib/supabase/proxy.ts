import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getMarketingUrl } from "@/lib/site-config";
import {
  getSupabasePublicAnonKey,
  getSupabasePublicUrl,
  isAuthRequired,
  sanitizeAuthNextPath,
} from "./config";
import {
  extractHostnameFromRequest,
  hasLoggedInCookie,
  hasReturningUserCookie,
  isLocalHostname,
  LOGGED_IN_COOKIE,
  setLoggedInCookie,
  setReturningUserCookie,
} from "./returning";

const EXACT_PUBLIC_PATHS = new Set([
  "/mcp",
  "/login",
  "/manifest.webmanifest",
  "/robots.txt",
  "/icon.png",
  "/favicon.ico",
  "/sw.js",
]);

const PREFIX_PUBLIC_PATHS = [
  "/mcp/",
  "/api/",
  "/.well-known/",
  "/oauth/",
  "/auth/",
  "/login/",
];

/**
 * Returns true for public, machine, MCP, OAuth, auth-callback, and metadata routes
 * that must NEVER be redirected to `/login`.
 */
export function isPublicOrMachineRoute(pathname: string): boolean {
  if (EXACT_PUBLIC_PATHS.has(pathname) || pathname === "/api") {
    return true;
  }
  return PREFIX_PUBLIC_PATHS.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Returns true for machine/auth routes where proxy should skip Supabase cookie refresh
 * altogether to guarantee zero latency or PKCE interference.
 */
export function shouldBypassSupabaseProxy(pathname: string): boolean {
  if (
    pathname === "/mcp" ||
    pathname === "/api" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/robots.txt" ||
    pathname === "/icon.png" ||
    pathname === "/favicon.ico" ||
    pathname === "/sw.js"
  ) {
    return true;
  }
  return (
    pathname.startsWith("/mcp/") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/.well-known/") ||
    pathname.startsWith("/oauth/") ||
    pathname.startsWith("/auth/")
  );
}

/**
 * Refreshes Supabase Auth session cookies in Next.js 16 `src/proxy.ts` and
 * enforces Flake's login + returning-user redirect flow.
 *
 * - Never intercepts or redirects `/mcp`, `/mcp/*`, `/api/*`, `/.well-known/*`,
 *   `/oauth/*`, `/login`, `/auth/*`, `/manifest.webmanifest`, `/robots.txt`, `/icon.png`.
 * - Enforces authentication by default whenever Supabase Auth is configured
 *   (override with `NEXT_PUBLIC_REQUIRE_AUTH=false`).
 * - Brand-new visitors (no `flake_returning=1` cookie) on `app.tryflake.com`
 *   are redirected to `https://tryflake.com`; returning users go directly to `/login`.
 * - Authenticated users automatically receive the cross-subdomain `flake_returning=1`
 *   cookie (`.tryflake.com`) and are bounced straight from `/login` into `/`.
 */
export async function updateSupabaseSession(
  request: NextRequest,
  initialResponse?: NextResponse
): Promise<NextResponse> {
  let supabaseResponse = initialResponse ?? NextResponse.next({ request });

  const { pathname, search } = request.nextUrl;
  if (shouldBypassSupabaseProxy(pathname)) {
    return supabaseResponse;
  }

  const url = getSupabasePublicUrl();
  const anonKey = getSupabasePublicAnonKey();
  if (!url || !anonKey) {
    return supabaseResponse;
  }

  const requireAuth = isAuthRequired();
  const hasSupabaseCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-"));

  // Fast path: no session cookies present and auth is optional -> skip remote Auth check.
  if (!hasSupabaseCookie && !requireAuth) {
    return supabaseResponse;
  }

  let isAuthenticated = false;
  if (hasSupabaseCookie) {
    const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    });

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      isAuthenticated = Boolean(user);
    } catch {
      // Never fail-crash app navigation on transient Supabase Auth errors
      isAuthenticated = false;
    }
  }

  const hadStaleLoggedInCookie =
    !isAuthenticated && request.cookies.get(LOGGED_IN_COOKIE)?.value === "1";

  // Stamp the shared `.tryflake.com` cookies on authenticated sessions, or clear active login flag if expired
  if (isAuthenticated) {
    if (!hasReturningUserCookie(request)) {
      setReturningUserCookie(supabaseResponse, request);
    }
    if (!hasLoggedInCookie(request)) {
      setLoggedInCookie(supabaseResponse, request, true);
    }
  } else if (hadStaleLoggedInCookie) {
    setLoggedInCookie(supabaseResponse, request, false);
  }

  // Already logged in and visiting /login -> bounce straight into Flake
  if (isAuthenticated && pathname === "/login") {
    const nextPath = sanitizeAuthNextPath(request.nextUrl.searchParams.get("next"));
    const targetUrl = request.nextUrl.clone();
    const parsedTarget = new URL(nextPath, request.nextUrl.origin);
    targetUrl.pathname = parsedTarget.pathname;
    targetUrl.search = parsedTarget.search;

    const redirectResponse = NextResponse.redirect(targetUrl, 307);
    for (const cookie of supabaseResponse.cookies.getAll()) {
      redirectResponse.cookies.set(cookie);
    }
    if (!hasReturningUserCookie(request)) {
      setReturningUserCookie(redirectResponse, request);
    }
    if (!hasLoggedInCookie(request)) {
      setLoggedInCookie(redirectResponse, request, true);
    }
    return redirectResponse;
  }

  // Enforce authentication for app routes when required (default: enabled)
  if (requireAuth && !isAuthenticated && !isPublicOrMachineRoute(pathname)) {
    const isReturning =
      hasReturningUserCookie(request) ||
      request.nextUrl.searchParams.get("returning") === "1";
    const hostname = extractHostnameFromRequest(request);
    const marketingUrl = getMarketingUrl();

    let marketingHostname: string | null = null;
    if (marketingUrl) {
      try {
        marketingHostname = new URL(marketingUrl).hostname.toLowerCase();
      } catch {
        marketingHostname = null;
      }
    }

    // First-time visitor on production app host -> redirect back to Framer marketing lander
    if (
      !isReturning &&
      marketingUrl &&
      !isLocalHostname(hostname) &&
      hostname !== marketingHostname
    ) {
      const redirectResponse = NextResponse.redirect(marketingUrl, 307);
      for (const cookie of supabaseResponse.cookies.getAll()) {
        redirectResponse.cookies.set(cookie);
      }
      if (hadStaleLoggedInCookie) {
        setLoggedInCookie(redirectResponse, request, false);
      }
      return redirectResponse;
    }

    // Returning user (has logged in before) or localhost dev -> go straight to /login
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    if (pathname && pathname !== "/") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }

    const redirectResponse = NextResponse.redirect(loginUrl, 307);
    for (const cookie of supabaseResponse.cookies.getAll()) {
      redirectResponse.cookies.set(cookie);
    }
    if (hadStaleLoggedInCookie) {
      setLoggedInCookie(redirectResponse, request, false);
    }
    return redirectResponse;
  }

  return supabaseResponse;
}
