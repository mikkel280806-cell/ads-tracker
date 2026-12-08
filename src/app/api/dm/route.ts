import { connection, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSupabaseServerClient } from "@/lib/supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  DmColleague,
  DmConversationSummary,
  DmMessage,
  DmSharedSnapshot,
} from "@/lib/types";

const sharedSnapshotSchema = z
  .object({
    type: z.enum(["ad", "brand"]),
    id: z.string().min(1),
    title: z.string().min(1).max(300),
    subtitle: z.string().max(400).optional(),
    brand_id: z.string().max(200).optional(),
    brand_name: z.string().max(200).optional(),
    thumbnail_url: z.string().max(2000).optional().nullable(),
    logo_url: z.string().max(2000).optional().nullable(),
    media_type: z.enum(["video", "image", "carousel"]).optional(),
    category: z.string().max(200).optional(),
    market: z.enum(["DK", "US", "EU", "GLOBAL"]).optional(),
    active_ads_count: z.number().int().nonnegative().optional(),
  })
  .optional()
  .nullable();

const postDmSchema = z.object({
  recipientId: z.string().uuid("Ugyldig modtager."),
  body: z.string().max(2000, "Beskeden må højst være 2000 tegn.").optional(),
  sharedAdId: z.string().min(1).max(200).optional().nullable(),
  sharedBrandId: z.string().min(1).max(200).optional().nullable(),
  sharedSnapshot: sharedSnapshotSchema,
});

const patchDmSchema = z.object({
  peerId: z.string().uuid("Ugyldig samtale-ID."),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeColleague(
  row: {
    id: string;
    email: string | null;
    full_name: string | null;
    avatar_url: string | null;
  },
  isSelf: boolean
): DmColleague {
  const email = (row.email || "").trim();
  const fullName =
    (row.full_name || "").trim() ||
    (email ? email.split("@")[0] : "Flake-bruger");
  return {
    id: row.id,
    email,
    full_name: isSelf ? `${fullName} (Dig)` : fullName,
    avatar_url: row.avatar_url || null,
    is_self: isSelf || undefined,
  };
}

async function resolveAuthenticatedUser() {
  const authClient = await createSupabaseServerClient();
  const dbClient = getSupabaseServerClient();
  if (!authClient || !dbClient) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: "Supabase er ikke konfigureret." },
        { status: 503 }
      ),
      user: null,
      db: null,
    };
  }

  const {
    data: { user },
    error,
  } = await authClient.auth.getUser();

  if (error || !user) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: "Log ind for at bruge beskeder." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
      user: null,
      db: null,
    };
  }

  return { errorResponse: null, user, db: dbClient };
}

export async function GET(request: NextRequest) {
  await connection();

  const { errorResponse, user, db } = await resolveAuthenticatedUser();
  if (errorResponse || !user || !db) return errorResponse!;

  const summaryOnly = request.nextUrl.searchParams.get("summaryOnly") === "1";
  const rawPeerId = (request.nextUrl.searchParams.get("peerId") || "").trim();
  const validPeerId = UUID_REGEX.test(rawPeerId) ? rawPeerId : null;

  try {
    if (summaryOnly) {
      const { count, error: countErr } = await db
        .from("adtrack_direct_messages")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", user.id)
        .neq("sender_id", user.id)
        .is("read_at", null);

      if (countErr) throw countErr;

      return NextResponse.json(
        {
          ok: true,
          currentUserId: user.id,
          unreadTotal: count ?? 0,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const [profilesRes, recentMsgsRes] = await Promise.all([
      db
        .from("adtrack_profiles")
        .select("id, email, full_name, avatar_url")
        .order("full_name", { ascending: true }),
      db
        .from("adtrack_direct_messages")
        .select(
          "id, sender_id, recipient_id, body, shared_ad_id, shared_brand_id, shared_snapshot, read_at, created_at"
        )
        .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    if (profilesRes.error) throw profilesRes.error;
    if (recentMsgsRes.error) throw recentMsgsRes.error;

    const profileRows = profilesRes.data || [];
    const others = profileRows.filter((p) => p.id !== user.id);
    const selfRow = profileRows.find((p) => p.id === user.id);

    const colleagues: DmColleague[] =
      others.length > 0
        ? others.map((p) => normalizeColleague(p, false))
        : selfRow
          ? [normalizeColleague(selfRow, true)]
          : [
              {
                id: user.id,
                email: user.email || "",
                full_name: "Dig (Noter)",
                avatar_url: null,
                is_self: true,
              },
            ];

    const recentMessages = (recentMsgsRes.data || []) as DmMessage[];
    const lastByPeer = new Map<string, DmMessage>();
    const unreadByPeer = new Map<string, number>();
    let unreadTotal = 0;

    for (const msg of recentMessages) {
      const isIncoming = msg.recipient_id === user.id && msg.sender_id !== user.id;
      const peerId =
        msg.sender_id === user.id ? msg.recipient_id : msg.sender_id;

      if (!lastByPeer.has(peerId)) {
        lastByPeer.set(peerId, msg);
      }
      if (isIncoming && !msg.read_at) {
        unreadTotal += 1;
        unreadByPeer.set(peerId, (unreadByPeer.get(peerId) || 0) + 1);
      }
    }

    const conversations: DmConversationSummary[] = colleagues
      .map((colleague) => ({
        colleague,
        last_message: lastByPeer.get(colleague.id) || null,
        unread_count: unreadByPeer.get(colleague.id) || 0,
      }))
      .sort((a, b) => {
        const ta = a.last_message
          ? new Date(a.last_message.created_at).getTime()
          : 0;
        const tb = b.last_message
          ? new Date(b.last_message.created_at).getTime()
          : 0;
        if (tb !== ta) return tb - ta;
        return a.colleague.full_name.localeCompare(
          b.colleague.full_name,
          "da"
        );
      });

    let messages: DmMessage[] = [];
    if (validPeerId) {
      const threadQuery =
        validPeerId === user.id
          ? db
              .from("adtrack_direct_messages")
              .select(
                "id, sender_id, recipient_id, body, shared_ad_id, shared_brand_id, shared_snapshot, read_at, created_at"
              )
              .eq("sender_id", user.id)
              .eq("recipient_id", user.id)
              .order("created_at", { ascending: true })
              .limit(120)
          : db
              .from("adtrack_direct_messages")
              .select(
                "id, sender_id, recipient_id, body, shared_ad_id, shared_brand_id, shared_snapshot, read_at, created_at"
              )
              .or(
                `and(sender_id.eq.${user.id},recipient_id.eq.${validPeerId}),and(sender_id.eq.${validPeerId},recipient_id.eq.${user.id})`
              )
              .order("created_at", { ascending: true })
              .limit(120);

      const { data: threadRows, error: threadErr } = await threadQuery;
      if (threadErr) throw threadErr;
      messages = (threadRows || []) as DmMessage[];
    }

    return NextResponse.json(
      {
        ok: true,
        currentUserId: user.id,
        unreadTotal,
        colleagues,
        conversations,
        messages,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("GET /api/dm error:", err);
    return NextResponse.json(
      { ok: false, error: "Kunne ikke indlæse beskeder." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  await connection();

  const { errorResponse, user, db } = await resolveAuthenticatedUser();
  if (errorResponse || !user || !db) return errorResponse!;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Ugyldigt JSON-format." },
      { status: 400 }
    );
  }

  const parsed = postDmSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message || "Ugyldig besked.",
      },
      { status: 400 }
    );
  }

  const cleanBody = (parsed.data.body || "").trim();
  const sharedAdId = parsed.data.sharedAdId || null;
  const sharedBrandId = parsed.data.sharedBrandId || null;

  if (!cleanBody && !sharedAdId && !sharedBrandId) {
    return NextResponse.json(
      { ok: false, error: "Skriv en besked eller vedhæft en video eller et brand." },
      { status: 400 }
    );
  }

  try {
    const { data: recipient, error: recErr } = await db
      .from("adtrack_profiles")
      .select("id")
      .eq("id", parsed.data.recipientId)
      .maybeSingle();

    if (recErr) throw recErr;
    if (!recipient) {
      return NextResponse.json(
        { ok: false, error: "Modtageren blev ikke fundet." },
        { status: 404 }
      );
    }

    const { data: inserted, error: insertErr } = await db
      .from("adtrack_direct_messages")
      .insert({
        sender_id: user.id,
        recipient_id: parsed.data.recipientId,
        body: cleanBody,
        shared_ad_id: sharedAdId,
        shared_brand_id: sharedBrandId,
        shared_snapshot: (parsed.data.sharedSnapshot ?? null) as DmSharedSnapshot | null,
      })
      .select(
        "id, sender_id, recipient_id, body, shared_ad_id, shared_brand_id, shared_snapshot, read_at, created_at"
      )
      .single();

    if (insertErr) throw insertErr;

    return NextResponse.json(
      { ok: true, message: inserted as DmMessage },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/dm error:", err);
    return NextResponse.json(
      { ok: false, error: "Kunne ikke sende beskeden." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  await connection();

  const { errorResponse, user, db } = await resolveAuthenticatedUser();
  if (errorResponse || !user || !db) return errorResponse!;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Ugyldigt JSON-format." },
      { status: 400 }
    );
  }

  const parsed = patchDmSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Ugyldig samtale-ID." },
      { status: 400 }
    );
  }

  try {
    const { error: updateErr } = await db
      .from("adtrack_direct_messages")
      .update({ read_at: new Date().toISOString() })
      .eq("sender_id", parsed.data.peerId)
      .eq("recipient_id", user.id)
      .is("read_at", null);

    if (updateErr) throw updateErr;

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("PATCH /api/dm error:", err);
    return NextResponse.json(
      { ok: false, error: "Kunne ikke markere som læst." },
      { status: 500 }
    );
  }
}
