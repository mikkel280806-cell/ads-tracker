import { connection, NextResponse } from "next/server";
import {
  embedTextWithGemini,
  formatPgVector,
  GEMINI_EMBEDDING_DIMENSIONS,
  isGeminiConfigured,
} from "@/lib/ai-enrichment";
import { LIKES_FOLDER_ID } from "@/lib/folder-tree";
import { getSupabaseServerClient } from "@/lib/supabase";

interface PersonalizeBusinessInput {
  company?: string;
  role?: string;
  business_niche?: string;
  business_description?: string;
  preferred_formats?: string[];
  default_market?: string;
}

interface PersonalizeRequestBody {
  watchedIds?: string[];
  skippedIds?: string[];
  business?: PersonalizeBusinessInput | null;
}

interface SeedEmbeddingRow {
  id: string;
  embedding: unknown;
  board_ids: string[] | null;
  is_fav: string | boolean | null;
}

function parsePgVector(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    if (raw.length !== GEMINI_EMBEDDING_DIMENSIONS) return null;
    const nums = raw.map(Number);
    return nums.every(Number.isFinite) ? nums : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
  const parts = trimmed.slice(1, -1).split(",");
  if (parts.length !== GEMINI_EMBEDDING_DIMENSIONS) return null;
  const out = new Array<number>(GEMINI_EMBEDDING_DIMENSIONS);
  for (let i = 0; i < GEMINI_EMBEDDING_DIMENSIONS; i++) {
    const v = Number(parts[i]);
    if (!Number.isFinite(v)) return null;
    out[i] = v;
  }
  return out;
}

function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  if (normSq <= 0) return vec;
  const inv = 1 / Math.sqrt(normSq);
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] * inv;
  }
  return out;
}

function addWeighted(target: number[], vec: number[], weight: number): void {
  for (let i = 0; i < target.length; i++) {
    target[i] += vec[i] * weight;
  }
}

function buildBusinessQueryText(business?: PersonalizeBusinessInput | null): string {
  if (!business) return "";
  const parts: string[] = [];
  if (business.company?.trim()) parts.push(`Brand/Company: ${business.company.trim()}`);
  if (business.business_niche?.trim()) parts.push(`Niche: ${business.business_niche.trim()}`);
  if (business.business_description?.trim()) {
    parts.push(`Products & Audience: ${business.business_description.trim()}`);
  }
  if (Array.isArray(business.preferred_formats) && business.preferred_formats.length > 0) {
    parts.push(`Preferred ad formats: ${business.preferred_formats.join(", ")}`);
  }
  return parts.join(". ").slice(0, 800);
}

export async function POST(request: Request) {
  await connection();

  const emptyResponse = () =>
    NextResponse.json(
      { ok: true, scores: {}, seedCount: 0, hasBusinessVector: false },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );

  try {
    const body = (await request.json().catch(() => ({}))) as PersonalizeRequestBody;
    const watchedIds = Array.isArray(body?.watchedIds)
      ? body.watchedIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0).slice(0, 30)
      : [];
    const skippedIds = Array.isArray(body?.skippedIds)
      ? body.skippedIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0).slice(0, 20)
      : [];
    const business = body?.business ?? null;

    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return emptyResponse();
    }

    const watchedSet = new Set(watchedIds);
    const skippedSet = new Set(skippedIds);
    const extraIds = Array.from(new Set([...watchedIds, ...skippedIds]));

    const [savedRes, behaviorRes] = await Promise.all([
      supabase
        .from("adtrack_ads")
        .select("id, embedding, board_ids, is_fav:payload->>is_favorite")
        .not("embedding", "is", null)
        .or("board_ids.neq.{},payload->>is_favorite.eq.true")
        .limit(80),
      extraIds.length > 0
        ? supabase
            .from("adtrack_ads")
            .select("id, embedding, board_ids, is_fav:payload->>is_favorite")
            .in("id", extraIds)
            .not("embedding", "is", null)
            .limit(50)
        : Promise.resolve({ data: [] as SeedEmbeddingRow[], error: null }),
    ]);

    const seedMap = new Map<string, SeedEmbeddingRow>();
    for (const row of (savedRes.data || []) as SeedEmbeddingRow[]) {
      seedMap.set(row.id, row);
    }
    for (const row of (behaviorRes.data || []) as SeedEmbeddingRow[]) {
      if (!seedMap.has(row.id)) seedMap.set(row.id, row);
    }

    const posSum = new Array<number>(GEMINI_EMBEDDING_DIMENSIONS).fill(0);
    const negSum = new Array<number>(GEMINI_EMBEDDING_DIMENSIONS).fill(0);
    let posTotalWeight = 0;
    let negTotalWeight = 0;
    let seedCount = 0;

    for (const row of Array.from(seedMap.values()).slice(0, 120)) {
      const vec = parsePgVector(row.embedding);
      if (!vec) continue;

      const boards = Array.isArray(row.board_ids) ? row.board_ids : [];
      const inCustomFolder = boards.some((b) => b && b !== LIKES_FOLDER_ID);
      const isLiked =
        row.is_fav === true ||
        row.is_fav === "true" ||
        boards.includes(LIKES_FOLDER_ID);

      let weight = 0;
      if (inCustomFolder) weight = 3.2;
      else if (isLiked) weight = 2.2;
      else if (watchedSet.has(row.id)) weight = 1.6;
      else if (skippedSet.has(row.id)) weight = -0.45;

      if (weight > 0) {
        addWeighted(posSum, vec, weight);
        posTotalWeight += weight;
        seedCount++;
      } else if (weight < 0) {
        addWeighted(negSum, vec, Math.abs(weight));
        negTotalWeight += Math.abs(weight);
      }
    }

    const combined = new Array<number>(GEMINI_EMBEDDING_DIMENSIONS).fill(0);
    let hasBehaviorCentroid = false;

    if (posTotalWeight > 0) {
      const posUnit = l2Normalize(posSum);
      addWeighted(combined, posUnit, 1);
      if (negTotalWeight > 0) {
        const negUnit = l2Normalize(negSum);
        // Cap negative push so it refines taste without flipping the positive centroid
        addWeighted(combined, negUnit, -0.25);
      }
      hasBehaviorCentroid = true;
    }

    let hasBusinessVector = false;
    const businessText = buildBusinessQueryText(business);
    if (businessText && isGeminiConfigured()) {
      try {
        const bizVec = await embedTextWithGemini(businessText, "RETRIEVAL_QUERY");
        const normalizedBiz = l2Normalize(bizVec);
        if (hasBehaviorCentroid) {
          const behaviorUnit = l2Normalize(combined);
          for (let i = 0; i < GEMINI_EMBEDDING_DIMENSIONS; i++) {
            combined[i] = behaviorUnit[i] * 0.65 + normalizedBiz[i] * 0.35;
          }
        } else {
          addWeighted(combined, normalizedBiz, 1);
        }
        hasBusinessVector = true;
      } catch (err) {
        console.warn("Business profile embedding fallback:", err);
      }
    }

    if (!hasBehaviorCentroid && !hasBusinessVector) {
      return emptyResponse();
    }

    const finalCentroid = l2Normalize(combined);
    const { data: rpcRows, error: rpcError } = await supabase.rpc(
      "reels_semantic_scores",
      {
        p_query_embedding: formatPgVector(finalCentroid),
        p_limit: 450,
      }
    );

    if (rpcError || !Array.isArray(rpcRows)) {
      console.warn("reels_semantic_scores RPC error:", rpcError?.message);
      return emptyResponse();
    }

    const scores: Record<string, number> = {};
    for (const row of rpcRows as Array<{ id?: string; similarity?: number | string }>) {
      if (typeof row.id === "string" && row.id) {
        const sim = Number(row.similarity);
        if (Number.isFinite(sim)) {
          scores[row.id] = Number(sim.toFixed(4));
        }
      }
    }

    return NextResponse.json(
      {
        ok: true,
        scores,
        seedCount,
        hasBusinessVector,
      },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    console.warn("POST /api/reels-personalize error:", err);
    return emptyResponse();
  }
}
