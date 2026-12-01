import { NextRequest, NextResponse } from "next/server";
import { transcribeAdVideo, type TranscribeRequestInput } from "@/lib/video-transcriber";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as TranscribeRequestInput;
    const result = await transcribeAdVideo(body);
    if (!result.ok) {
      const { status, ...payload } = result;
      return NextResponse.json(payload, status ? { status } : undefined);
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error("/api/transcribe error:", err);
    return NextResponse.json(
      {
        ok: false,
        message: err instanceof Error ? err.message : "Transskription fejlede uventet.",
      },
      { status: 500 }
    );
  }
}
