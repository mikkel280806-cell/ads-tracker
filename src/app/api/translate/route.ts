import crypto from "node:crypto";
import { connection, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const translateRequestSchema = z.object({
  texts: z.array(z.string().max(15000)).min(1).max(10),
  target: z.enum(["en"]).optional(),
});

interface CachedTranslationEntry {
  translations: string[];
  detectedSourceLanguages: (string | null)[];
}

const MAX_CACHE_ENTRIES = 200;
const translationCache = new Map<string, CachedTranslationEntry>();

let cachedServiceToken: { accessToken: string; expiresAtMs: number } | null = null;

function readCache(key: string): CachedTranslationEntry | null {
  const existing = translationCache.get(key);
  if (!existing) return null;
  translationCache.delete(key);
  translationCache.set(key, existing);
  return existing;
}

function writeCache(key: string, value: CachedTranslationEntry): void {
  if (translationCache.has(key)) {
    translationCache.delete(key);
  } else if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey !== undefined) {
      translationCache.delete(oldestKey);
    }
  }
  translationCache.set(key, value);
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function parseServiceAccountJson(raw: string): {
  client_email: string;
  private_key: string;
  token_uri?: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const jsonText = trimmed.startsWith("{")
      ? trimmed
      : Buffer.from(trimmed, "base64").toString("utf8");
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (
      typeof parsed.client_email === "string" &&
      typeof parsed.private_key === "string"
    ) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, "\n"),
        token_uri:
          typeof parsed.token_uri === "string"
            ? parsed.token_uri
            : "https://oauth2.googleapis.com/token",
      };
    }
  } catch {
    return null;
  }
  return null;
}

async function getServiceAccountAccessToken(rawJson: string): Promise<string> {
  const nowMs = Date.now();
  if (cachedServiceToken && cachedServiceToken.expiresAtMs - 60_000 > nowMs) {
    return cachedServiceToken.accessToken;
  }

  const creds = parseServiceAccountJson(rawJson);
  if (!creds) {
    throw new Error("GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON er ugyldig.");
  }

  const tokenUri = creds.token_uri || "https://oauth2.googleapis.com/token";
  const nowSec = Math.floor(nowMs / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: "https://www.googleapis.com/auth/cloud-translation",
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const tokenRes = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  const tokenJson = (await tokenRes.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  } | null;

  if (!tokenRes.ok || !tokenJson?.access_token) {
    throw new Error(
      tokenJson?.error_description ||
        tokenJson?.error ||
        "Kunne ikke hente OAuth2-token fra Google Cloud."
    );
  }

  const expiresInSec =
    typeof tokenJson.expires_in === "number" ? tokenJson.expires_in : 3600;
  cachedServiceToken = {
    accessToken: tokenJson.access_token,
    expiresAtMs: nowMs + expiresInSec * 1000,
  };

  return tokenJson.access_token;
}

async function resolveProfileTargetLanguage(fallbackTarget?: "en"): Promise<"en"> {
  try {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return fallbackTarget || "en";

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return fallbackTarget || "en";

    const metaLang = user.user_metadata?.preferred_language;
    if (metaLang === "en") return "en";

    const { data: profileRow } = await supabase
      .from("adtrack_profiles")
      .select("preferred_language")
      .eq("id", user.id)
      .maybeSingle<{ preferred_language?: string | null }>();

    if (profileRow?.preferred_language === "en") return "en";
  } catch {
    // fallback safely
  }
  return fallbackTarget || "en";
}

export async function POST(request: NextRequest) {
  await connection();

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Ugyldigt JSON-format." },
      { status: 400 }
    );
  }

  const parsed = translateRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message || "Ugyldige oversættelsesfelter.",
      },
      { status: 400 }
    );
  }

  const { texts, target } = parsed.data;
  const targetLang = await resolveProfileTargetLanguage(target);

  const cacheKey = `${targetLang}\u001e${texts.join("\u001f")}`;
  const cached = readCache(cacheKey);
  if (cached) {
    return NextResponse.json({
      ok: true,
      target: targetLang,
      translations: cached.translations,
      detectedSourceLanguages: cached.detectedSourceLanguages,
      cached: true,
    });
  }

  const apiKey = (
    process.env.GOOGLE_CLOUD_TRANSLATE_API_KEY ||
    process.env.GOOGLE_TRANSLATE_API_KEY ||
    process.env.GOOGLE_CLOUD_API_KEY ||
    ""
  ).trim();
  const serviceAccountJson = (
    process.env.GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON || ""
  ).trim();

  if (!apiKey && !serviceAccountJson) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "Google Cloud Translate API er ikke konfigureret endnu. Tilføj GOOGLE_CLOUD_TRANSLATE_API_KEY i miljøvariablerne.",
      },
      { status: 503 }
    );
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (serviceAccountJson) {
      const accessToken = await getServiceAccountAccessToken(serviceAccountJson);
      headers.Authorization = `Bearer ${accessToken}`;
    } else {
      headers["X-Goog-Api-Key"] = apiKey;
    }

    const googleRes = await fetch(
      "https://translation.googleapis.com/language/translate/v2",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          q: texts,
          target: targetLang,
          format: "text",
        }),
      }
    );

    const googleJson = (await googleRes.json().catch(() => null)) as {
      data?: {
        translations?: Array<{
          translatedText?: string;
          detectedSourceLanguage?: string;
        }>;
      };
      error?: {
        code?: number;
        message?: string;
      };
    } | null;

    if (!googleRes.ok || !googleJson?.data?.translations) {
      return NextResponse.json(
        {
          ok: false,
          error:
            googleJson?.error?.message ||
            "Kunne ikke oversætte tekst via Google Cloud Translate.",
        },
        { status: googleRes.status >= 400 ? googleRes.status : 502 }
      );
    }

    const rawTranslations = googleJson.data.translations;
    const translations = texts.map(
      (orig, idx) => rawTranslations[idx]?.translatedText ?? orig
    );
    const detectedSourceLanguages = texts.map(
      (_orig, idx) => rawTranslations[idx]?.detectedSourceLanguage ?? null
    );

    writeCache(cacheKey, { translations, detectedSourceLanguages });

    return NextResponse.json({
      ok: true,
      target: targetLang,
      translations,
      detectedSourceLanguages,
    });
  } catch (err) {
    console.error("POST /api/translate error:", err);
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Kunne ikke oversætte tekst via Google Cloud Translate.",
      },
      { status: 502 }
    );
  }
}
