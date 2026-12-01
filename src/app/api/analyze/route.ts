import { NextRequest, NextResponse } from "next/server";
import { auditLandingPage } from "@/lib/lp-auditor";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { url?: string };
    const result = await auditLandingPage(body.url || "");
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, message: result.message },
        result.status ? { status: result.status } : undefined
      );
    }
    return NextResponse.json({ ok: true, audit: result.audit });
  } catch (err) {
    console.error("/api/analyze LP inspector error:", err);
    return NextResponse.json(
      { ok: false, message: "Kunne ikke hente landing page (timeout eller blokeret)." },
      { status: 500 }
    );
  }
}
