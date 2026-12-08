import { connection, NextResponse, type NextRequest } from "next/server";
import { sanitizeAuthNextPath } from "@/lib/supabase/config";
import { setLoggedInCookie, setReturningUserCookie } from "@/lib/supabase/returning";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function resolveCanonicalOrigin(request: NextRequest): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";

  if (forwardedHost && process.env.NODE_ENV !== "development") {
    return `${forwardedProto}://${forwardedHost}`;
  }

  return request.nextUrl.origin;
}

export async function GET(request: NextRequest) {
  await connection();

  const { searchParams } = request.nextUrl;
  const origin = resolveCanonicalOrigin(request);
  const nextPath = sanitizeAuthNextPath(searchParams.get("next"));

  const oauthError = searchParams.get("error");
  const oauthErrorDescription = searchParams.get("error_description");
  if (oauthError) {
    const message = oauthErrorDescription || oauthError;
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(message)}`
    );
  }

  const code = searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${origin}/login?error=supabase_not_configured`);
  }

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(error.message || "auth_callback_failed")}`
    );
  }

  const response = NextResponse.redirect(`${origin}${nextPath}`);
  setReturningUserCookie(response, request);
  setLoggedInCookie(response, request, true);
  return response;
}
