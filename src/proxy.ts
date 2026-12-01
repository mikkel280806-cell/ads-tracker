import { NextResponse, type NextRequest } from "next/server";
import { getAppHostname, getMarketingHostnames } from "@/lib/site-config";

function extractRequestHostname(request: NextRequest): string {
  const raw =
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    request.nextUrl.hostname ||
    "";
  return raw.split(",")[0].trim().split(":")[0].toLowerCase();
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hostname = extractRequestHostname(request);

  // 1. Subdomain rewrite for mcp.<domain> -> /api/mcp
  if (hostname.startsWith("mcp.") && (pathname === "/" || pathname === "/mcp")) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = "/api/mcp";
    return NextResponse.rewrite(rewriteUrl);
  }

  // 2. Optional temporary apex redirect before Framer DNS cutover
  if (
    process.env.REDIRECT_APEX_TO_APP === "true" &&
    process.env.NEXT_PUBLIC_APP_URL &&
    process.env.NEXT_PUBLIC_MARKETING_URL &&
    !pathname.startsWith("/api/") &&
    !pathname.startsWith("/mcp") &&
    !pathname.startsWith("/.well-known/") &&
    !pathname.startsWith("/oauth/")
  ) {
    const appHostname = getAppHostname();
    const marketingHosts = getMarketingHostnames();

    if (
      hostname &&
      appHostname &&
      hostname !== appHostname &&
      marketingHosts.includes(hostname)
    ) {
      const targetUrl = new URL(`https://${appHostname}${pathname}${search}`);
      return NextResponse.redirect(targetUrl, 307);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icons/|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2)$).*)",
  ],
};
