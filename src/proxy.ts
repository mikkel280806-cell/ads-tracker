import { NextResponse, type NextRequest } from "next/server";
import { getAppHostname, getMarketingHostnames } from "@/lib/site-config";
import {
  shouldBypassSupabaseProxy,
  updateSupabaseSession,
} from "@/lib/supabase/proxy";
import {
  extractHostnameFromRequest,
  hasReturningUserCookie,
} from "@/lib/supabase/returning";

export async function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const hostname = extractHostnameFromRequest(request);

  // 1. Subdomain rewrite for mcp.<domain> -> /api/mcp
  if (hostname.startsWith("mcp.") && (pathname === "/" || pathname === "/mcp")) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = "/api/mcp";
    return NextResponse.rewrite(rewriteUrl);
  }

  // 2. Apex / marketing host -> auto-redirect returning users (or when REDIRECT_APEX_TO_APP=true) to app.tryflake.com
  if (
    !pathname.startsWith("/api/") &&
    !pathname.startsWith("/mcp") &&
    !pathname.startsWith("/.well-known/") &&
    !pathname.startsWith("/oauth/")
  ) {
    const appHostname = getAppHostname();
    const marketingHosts = getMarketingHostnames();
    const isMarketingHost =
      Boolean(hostname) &&
      Boolean(appHostname) &&
      hostname !== appHostname &&
      marketingHosts.includes(hostname);

    const stayOnLander =
      searchParams.get("stay") === "1" ||
      searchParams.get("noredirect") === "1";

    if (
      isMarketingHost &&
      !stayOnLander &&
      (process.env.REDIRECT_APEX_TO_APP === "true" ||
        hasReturningUserCookie(request))
    ) {
      const targetUrl = new URL(`https://${appHostname}${pathname}${search}`);
      return NextResponse.redirect(targetUrl, 307);
    }
  }

  // 3. Never intercept machine, MCP, OAuth, API, or metadata routes
  if (shouldBypassSupabaseProxy(pathname)) {
    return NextResponse.next();
  }

  // 4. Refresh Supabase Auth session cookies & enforce login / returning-user redirect flow
  return updateSupabaseSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icons/|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2)$).*)",
  ],
};
