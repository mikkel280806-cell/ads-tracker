import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getSupabasePublicAnonKey,
  getSupabasePublicUrl,
  isAuthRequired,
} from "./config";

const EXACT_PUBLIC_PATHS = new Set([
  "/mcp",
  "/login",
  "/manifest.webmanifest",
  "/robots.txt",
  "/icon.png",
  "/favicon.ico",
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
    pathname === "/favicon.ico"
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
 * Refreshes Supabase Auth session cookies in Next.js 16 `src/proxy.ts`.
 *
 * - Never intercepts or redirects `/mcp`, `/mcp/*`, `/api/*`, `/.well-known/*`,
 *   `/oauth/*`, `/login`, `/auth/*`, `/manifest.webmanifest`, `/robots.txt`, `/icon.png`.
 * - ONLY redirects unauthenticated users to `/login` when
 *   `process.env.NEXT_PUBLIC_REQUIRE_AUTH === "true"`.
 * - Zero overhead for unauthenticated requests when auth enforcement is off.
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

  let isAuthenticated = false;
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user);
  } catch {
    // Never fail-crash app navigation on transient Supabase Auth errors
    isAuthenticated = false;
  }

  // Only enforce redirect when explicitly opted in via NEXT_PUBLIC_REQUIRE_AUTH=true
  if (requireAuth && !isAuthenticated && !isPublicOrMachineRoute(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    if (pathname && pathname !== "/") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }

    const redirectResponse = NextResponse.redirect(loginUrl);
    for (const cookie of supabaseResponse.cookies.getAll()) {
      redirectResponse.cookies.set(cookie);
    }
    return redirectResponse;
  }

  return supabaseResponse;
}
