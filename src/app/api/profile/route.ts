import { connection, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAppUrl, getMcpEndpointUrl } from "@/lib/site-config";
import { getConnectorStatus } from "@/lib/supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const updateProfileSchema = z.object({
  full_name: z
    .string()
    .trim()
    .max(120, "Navnet må højst være 120 tegn.")
    .optional(),
  company: z
    .string()
    .trim()
    .max(120, "Firmanavn må højst være 120 tegn.")
    .optional(),
  role: z
    .string()
    .trim()
    .max(120, "Rolle må højst være 120 tegn.")
    .optional(),
  business_niche: z
    .string()
    .trim()
    .max(160, "Branche må højst være 160 tegn.")
    .optional(),
  business_description: z
    .string()
    .trim()
    .max(320, "Beskrivelsen må højst være 320 tegn.")
    .optional(),
  preferred_formats: z
    .array(z.string().trim().max(48))
    .max(8, "Vælg højst 8 foretrukne formater.")
    .optional(),
  default_market: z.enum(["ALL", "DK", "US"]).optional(),
  preferred_language: z.enum(["en"]).optional(),
});

interface ProfileRow {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  company?: string | null;
  role?: string | null;
  default_market?: string | null;
  preferred_language?: string | null;
  created_at: string | null;
  updated_at: string | null;
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code || "";
  const msg = (error.message || "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("column") ||
    msg.includes("schema cache")
  );
}

function extractProviders(user: {
  app_metadata?: Record<string, unknown>;
  identities?: Array<{ provider?: string }>;
}): string[] {
  const providers = new Set<string>();
  const metaProviders = user.app_metadata?.providers;
  if (Array.isArray(metaProviders)) {
    for (const p of metaProviders) {
      if (typeof p === "string" && p.trim()) providers.add(p.trim());
    }
  }
  if (
    typeof user.app_metadata?.provider === "string" &&
    user.app_metadata.provider.trim()
  ) {
    providers.add(user.app_metadata.provider.trim());
  }
  if (Array.isArray(user.identities)) {
    for (const ident of user.identities) {
      if (typeof ident.provider === "string" && ident.provider.trim()) {
        providers.add(ident.provider.trim());
      }
    }
  }
  return Array.from(providers);
}

function normalizeMarket(value: unknown): "ALL" | "DK" | "US" {
  return value === "DK" || value === "US" ? value : "ALL";
}

function normalizeLanguage(value: unknown): "en" {
  return value === "en" ? "en" : "en";
}

function buildProfilePayload(
  user: {
    id: string;
    email?: string;
    created_at?: string;
    user_metadata?: Record<string, unknown>;
    app_metadata?: Record<string, unknown>;
    identities?: Array<{ provider?: string }>;
  },
  row: ProfileRow | null
) {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const metaFullName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    "";
  const metaAvatar =
    (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
    (typeof meta.picture === "string" && meta.picture.trim()) ||
    null;
  const metaCompany =
    typeof meta.company === "string" ? meta.company.trim() : "";
  const metaRole = typeof meta.role === "string" ? meta.role.trim() : "";
  const metaBusinessNiche =
    typeof meta.business_niche === "string" ? meta.business_niche.trim() : "";
  const metaBusinessDescription =
    typeof meta.business_description === "string"
      ? meta.business_description.trim()
      : "";
  const metaPreferredFormats = Array.isArray(meta.preferred_formats)
    ? meta.preferred_formats.filter(
        (v): v is string => typeof v === "string" && v.trim().length > 0
      )
    : [];
  const metaMarket =
    typeof meta.default_market === "string" ? meta.default_market : undefined;
  const metaLanguage =
    typeof meta.preferred_language === "string"
      ? meta.preferred_language
      : undefined;

  return {
    id: user.id,
    email: row?.email || user.email || "",
    full_name: row?.full_name ?? metaFullName,
    avatar_url: row?.avatar_url || metaAvatar,
    company: row?.company ?? metaCompany,
    role: row?.role ?? metaRole,
    business_niche: metaBusinessNiche,
    business_description: metaBusinessDescription,
    preferred_formats: metaPreferredFormats,
    default_market: normalizeMarket(row?.default_market ?? metaMarket),
    preferred_language: normalizeLanguage(row?.preferred_language ?? metaLanguage),
    created_at: row?.created_at || user.created_at || null,
    updated_at: row?.updated_at || null,
    providers: extractProviders(user),
  };
}

async function fetchProfileRow(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  userId: string
): Promise<ProfileRow | null> {
  const extended = await supabase
    .from("adtrack_profiles")
    .select(
      "id, email, full_name, avatar_url, company, role, default_market, preferred_language, created_at, updated_at"
    )
    .eq("id", userId)
    .maybeSingle<ProfileRow>();

  if (!extended.error) {
    return extended.data ?? null;
  }

  if (isMissingColumnError(extended.error)) {
    const base = await supabase
      .from("adtrack_profiles")
      .select("id, email, full_name, avatar_url, created_at, updated_at")
      .eq("id", userId)
      .maybeSingle<ProfileRow>();
    return base.data ?? null;
  }

  return null;
}

export async function GET(request: NextRequest) {
  await connection();

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: "Supabase Auth er ikke konfigureret." },
      { status: 503 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { ok: false, error: "Du skal være logget ind for at se din profil." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const row = await fetchProfileRow(supabase, user.id);

  const origin =
    request.nextUrl.origin && !request.nextUrl.origin.includes("localhost")
      ? request.nextUrl.origin
      : getAppUrl();

  return NextResponse.json(
    {
      ok: true,
      profile: buildProfilePayload(user, row),
      connectors: getConnectorStatus(),
      endpoints: {
        app: getAppUrl(),
        mcp: getMcpEndpointUrl(origin),
        skill: `${origin}/mcp/skill.md`,
      },
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}

export async function PATCH(request: NextRequest) {
  await connection();

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: "Supabase Auth er ikke konfigureret." },
      { status: 503 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { ok: false, error: "Du skal være logget ind for at opdatere din profil." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Ugyldigt JSON-format." },
      { status: 400 }
    );
  }

  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message || "Ugyldige profilfelter.",
      },
      { status: 400 }
    );
  }

  const {
    full_name,
    company,
    role,
    business_niche,
    business_description,
    preferred_formats,
    default_market,
    preferred_language,
  } = parsed.data;

  // 1. Always persist onto Supabase Auth user_metadata (works across devices immediately)
  const nextMeta: Record<string, unknown> = {};
  if (full_name !== undefined) nextMeta.full_name = full_name || null;
  if (company !== undefined) nextMeta.company = company || null;
  if (role !== undefined) nextMeta.role = role || null;
  if (business_niche !== undefined) nextMeta.business_niche = business_niche || null;
  if (business_description !== undefined) {
    nextMeta.business_description = business_description || null;
  }
  if (preferred_formats !== undefined) {
    nextMeta.preferred_formats = preferred_formats;
  }
  if (default_market !== undefined) nextMeta.default_market = default_market;
  if (preferred_language !== undefined) nextMeta.preferred_language = preferred_language;

  const { data: updatedAuth, error: authUpdateError } =
    await supabase.auth.updateUser({
      data: nextMeta,
    });

  if (authUpdateError) {
    return NextResponse.json(
      {
        ok: false,
        error: authUpdateError.message || "Kunne ikke gemme profilindstillinger.",
      },
      { status: 500 }
    );
  }

  // 2. Also sync to public.adtrack_profiles (extended columns if migrated, else base columns)
  const extendedUpdate: Record<string, unknown> = {};
  if (full_name !== undefined) extendedUpdate.full_name = full_name || null;
  if (company !== undefined) extendedUpdate.company = company || null;
  if (role !== undefined) extendedUpdate.role = role || null;
  if (default_market !== undefined) extendedUpdate.default_market = default_market;
  if (preferred_language !== undefined) extendedUpdate.preferred_language = preferred_language;

  let updatedRow: ProfileRow | null = null;
  if (Object.keys(extendedUpdate).length > 0) {
    const extRes = await supabase
      .from("adtrack_profiles")
      .update(extendedUpdate)
      .eq("id", user.id)
      .select(
        "id, email, full_name, avatar_url, company, role, default_market, preferred_language, created_at, updated_at"
      )
      .maybeSingle<ProfileRow>();

    if (!extRes.error && extRes.data) {
      updatedRow = extRes.data;
    } else if (isMissingColumnError(extRes.error) && full_name !== undefined) {
      const baseRes = await supabase
        .from("adtrack_profiles")
        .update({ full_name: full_name || null })
        .eq("id", user.id)
        .select("id, email, full_name, avatar_url, created_at, updated_at")
        .maybeSingle<ProfileRow>();
      updatedRow = baseRes.data ?? null;
    }
  }

  const effectiveUser = updatedAuth.user ?? {
    ...user,
    user_metadata: {
      ...(user.user_metadata ?? {}),
      ...nextMeta,
    },
  };

  return NextResponse.json(
    {
      ok: true,
      profile: buildProfilePayload(effectiveUser, updatedRow),
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
