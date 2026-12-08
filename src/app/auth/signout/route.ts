import { connection, NextResponse, type NextRequest } from "next/server";
import { setLoggedInCookie } from "@/lib/supabase/returning";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  await connection();

  const supabase = await createSupabaseServerClient();
  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch {
      // Proceed cleanly even if session was already expired or missing
    }
  }

  const contentType = request.headers.get("content-type") || "";
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const response = NextResponse.redirect(
      new URL("/login", request.nextUrl.origin),
      303
    );
    setLoggedInCookie(response, request, false);
    return response;
  }

  const response = NextResponse.json(
    { ok: true },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
  setLoggedInCookie(response, request, false);
  return response;
}
