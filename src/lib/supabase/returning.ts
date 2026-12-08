import type { NextRequest, NextResponse } from "next/server";

export const RETURNING_USER_COOKIE = "flake_returning";
export const LOGGED_IN_COOKIE = "flake_logged_in";
export const RETURNING_USER_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

/**
 * Extracts the bare lowercase hostname from a Next.js request (handling
 * `x-forwarded-host`, `host`, and `nextUrl.hostname`).
 */
export function extractHostnameFromRequest(request: NextRequest): string {
  const raw =
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    request.nextUrl.hostname ||
    "";
  return raw.split(",")[0].trim().split(":")[0].toLowerCase();
}

export function isLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return (
    !h ||
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "0.0.0.0" ||
    h.endsWith(".local")
  );
}

/**
 * Resolves the shared parent cookie domain for cross-subdomain recognition
 * between `tryflake.com` (Framer lander) and `app.tryflake.com` (Flake app).
 * Returns `undefined` on localhost, IP addresses, or preview `*.vercel.app` hosts.
 */
export function resolveSharedCookieDomain(hostname: string): string | undefined {
  const h = hostname.trim().toLowerCase();
  if (h === "tryflake.com" || h.endsWith(".tryflake.com")) {
    return ".tryflake.com";
  }
  return undefined;
}

export function isHttpsRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) {
    return forwardedProto === "https";
  }
  return request.nextUrl.protocol === "https:";
}

export function hasReturningUserCookie(request: NextRequest): boolean {
  return request.cookies.get(RETURNING_USER_COOKIE)?.value === "1";
}

export function hasLoggedInCookie(request: NextRequest): boolean {
  return request.cookies.get(LOGGED_IN_COOKIE)?.value === "1";
}

function writeCrossSubdomainCookie(
  response: NextResponse,
  request: NextRequest,
  name: string,
  value: string
): void {
  const hostname = extractHostnameFromRequest(request);
  const domain = resolveSharedCookieDomain(hostname);
  const secure = isHttpsRequest(request) || Boolean(domain);

  response.cookies.set(name, value, {
    path: "/",
    maxAge: RETURNING_USER_MAX_AGE,
    sameSite: "lax",
    httpOnly: false,
    secure,
    ...(domain ? { domain } : {}),
  });
}

function writeClientCrossSubdomainCookie(name: string, value: string): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return;
  }
  try {
    const hostname = window.location.hostname.toLowerCase();
    const domain = resolveSharedCookieDomain(hostname);
    const isHttps = window.location.protocol === "https:";
    const parts = [
      `${name}=${value}`,
      "Path=/",
      `Max-Age=${RETURNING_USER_MAX_AGE}`,
      "SameSite=Lax",
    ];
    if (domain) {
      parts.push(`Domain=${domain}`);
    }
    if (isHttps || domain) {
      parts.push("Secure");
    }
    document.cookie = parts.join("; ");
  } catch {
    // Ignore cookie write errors in restricted contexts
  }
}

/**
 * Stamps the non-HttpOnly `flake_returning=1` cookie onto a NextResponse so
 * both `app.tryflake.com` (Next.js proxy) and `tryflake.com` (landing page)
 * immediately recognize returning Flake account holders.
 */
export function setReturningUserCookie(
  response: NextResponse,
  request: NextRequest
): void {
  writeCrossSubdomainCookie(response, request, RETURNING_USER_COOKIE, "1");
}

/**
 * Stamps or clears `flake_logged_in` ("1" when authenticated, "0" on explicit sign-out
 * or expired session) across `.tryflake.com` so the lander can auto-redirect live sessions.
 */
export function setLoggedInCookie(
  response: NextResponse,
  request: NextRequest,
  loggedIn: boolean
): void {
  writeCrossSubdomainCookie(
    response,
    request,
    LOGGED_IN_COOKIE,
    loggedIn ? "1" : "0"
  );
}

/**
 * Browser-side helper to stamp `flake_returning=1` immediately upon client-side
 * login, sign-up, or hydrated authenticated session.
 */
export function markReturningUserClient(): void {
  writeClientCrossSubdomainCookie(RETURNING_USER_COOKIE, "1");
}

export function markLoggedInClient(): void {
  writeClientCrossSubdomainCookie(LOGGED_IN_COOKIE, "1");
}

export function clearLoggedInClient(): void {
  writeClientCrossSubdomainCookie(LOGGED_IN_COOKIE, "0");
}
