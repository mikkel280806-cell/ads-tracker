import { connection, NextResponse } from "next/server";
import {
  createPresignedR2GetUrl,
  extractAllowedR2Key,
  isR2PresignConfigured,
} from "@/lib/r2-presign";

async function resolveR2RedirectResponse(request: Request): Promise<Response> {
  await connection();
  const reqUrl = new URL(request.url);
  const rawInput =
    (reqUrl.searchParams.get("key") || reqUrl.searchParams.get("url") || "").trim();

  const key = extractAllowedR2Key(rawInput);
  if (!key) {
    return new Response("Invalid or disallowed R2 key", { status: 400 });
  }

  if (isR2PresignConfigured()) {
    const presignedUrl = createPresignedR2GetUrl(key, 7200);
    if (presignedUrl) {
      return new Response(null, {
        status: 307,
        headers: {
          Location: presignedUrl,
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
  }

  const publicBase = (process.env.R2_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (publicBase) {
    return new Response(null, {
      status: 307,
      headers: {
        Location: `${publicBase}/${key}`,
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  return new Response("R2 media not configured", { status: 404 });
}

export async function GET(request: Request) {
  return resolveR2RedirectResponse(request);
}

export async function HEAD(request: Request) {
  return resolveR2RedirectResponse(request);
}

export async function POST(request: Request) {
  await connection();
  if (!isR2PresignConfigured()) {
    return NextResponse.json({ ok: true, urls: {}, expiresIn: 0 });
  }

  let body: { keys?: unknown };
  try {
    body = (await request.json()) as { keys?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const rawKeys = Array.isArray(body?.keys) ? body.keys.slice(0, 80) : [];
  const urls: Record<string, string> = {};
  for (const raw of rawKeys) {
    if (typeof raw !== "string") continue;
    const key = extractAllowedR2Key(raw);
    if (!key || urls[key]) continue;
    const presigned = createPresignedR2GetUrl(key, 7200);
    if (presigned) {
      urls[key] = presigned;
    }
  }

  return NextResponse.json(
    { ok: true, urls, expiresIn: 7200 },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    }
  );
}
