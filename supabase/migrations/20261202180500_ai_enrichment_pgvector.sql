-- =============================================================================
-- Flake AI Enrichment + pgvector Semantic Search Migration
-- Zero-downtime additive migration: NEVER drops or renames existing columns.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ENABLE pgvector IN extensions SCHEMA
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- 2. ADDITIVE AI ENRICHMENT & EMBEDDING COLUMNS ON public.adtrack_ads
-- -----------------------------------------------------------------------------
ALTER TABLE public.adtrack_ads
  ADD COLUMN IF NOT EXISTS ai_analysis jsonb,
  ADD COLUMN IF NOT EXISTS ai_analyzed_at timestamptz,
  ADD COLUMN IF NOT EXISTS embedding extensions.vector(768);

-- -----------------------------------------------------------------------------
-- 3. HNSW VECTOR INDEX & PARTIAL ANALYZED INDEX
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_embedding_hnsw
  ON public.adtrack_ads
  USING hnsw (embedding extensions.vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_ai_analyzed
  ON public.adtrack_ads (ai_analyzed_at DESC)
  WHERE ai_analyzed_at IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. ENRICH search_tsv COMPUTATION & SYNC TRIGGER WITH AI ANALYSIS FIELDS
--    Preserves existing 7-argument signature of adtrack_compute_search_tsv
--    and indexes semantic_summary, content_style, creative_target, hook_type,
--    and visual_hook whenever populated in ai_analysis or payload->'ai_analysis'.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adtrack_compute_search_tsv(
  p_brand_name text,
  p_headline text,
  p_primary_text text,
  p_extracted_hook text,
  p_landing_page_path text,
  p_user_notes text,
  p_payload jsonb
)
RETURNS tsvector
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_tags text := '';
  v_ai jsonb := CASE
    WHEN coalesce(jsonb_typeof(p_payload->'ai_analysis'), '') = 'object'
    THEN p_payload->'ai_analysis'
    ELSE NULL
  END;
BEGIN
  IF coalesce(jsonb_typeof(p_payload->'tags'), '') = 'array' THEN
    SELECT coalesce(string_agg(elem, ' '), '')
    INTO v_tags
    FROM jsonb_array_elements_text(p_payload->'tags') AS elem;
  END IF;

  RETURN
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_brand_name, '') || ' ' || coalesce(p_headline, '')
      ),
      'A'
    ) ||
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_payload->>'ai_hook_verbal', '') || ' ' ||
        coalesce(p_extracted_hook, '') || ' ' ||
        v_tags || ' ' ||
        coalesce(v_ai->>'content_style', '') || ' ' ||
        coalesce(v_ai->>'creative_target', '') || ' ' ||
        coalesce(v_ai->>'hook_type', '')
      ),
      'B'
    ) ||
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_primary_text, '') || ' ' ||
        coalesce(p_payload->>'cta_text', '') || ' ' ||
        coalesce(p_landing_page_path, '') || ' ' ||
        coalesce(v_ai->>'semantic_summary', '') || ' ' ||
        coalesce(v_ai->>'visual_hook', '')
      ),
      'C'
    ) ||
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_payload->>'ai_transcript', '') || ' ' ||
        coalesce(p_user_notes, '')
      ),
      'D'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.adtrack_sync_search_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_hook text;
  v_transcript text;
  v_ai jsonb;
  v_ai_tsv tsvector := ''::tsvector;
BEGIN
  v_hook := trim(coalesce(nullif(trim(coalesce(NEW.payload->>'ai_hook_verbal', '')), ''), NEW.extracted_hook, ''));
  v_transcript := trim(coalesce(NEW.payload->>'ai_transcript', ''));

  IF NEW.ai_analysis IS NULL AND coalesce(jsonb_typeof(NEW.payload->'ai_analysis'), '') = 'object' THEN
    NEW.ai_analysis := NEW.payload->'ai_analysis';
  END IF;

  v_ai := CASE
    WHEN coalesce(jsonb_typeof(NEW.ai_analysis), '') = 'object' THEN NEW.ai_analysis
    WHEN coalesce(jsonb_typeof(NEW.payload->'ai_analysis'), '') = 'object' THEN NEW.payload->'ai_analysis'
    ELSE NULL
  END;

  NEW.external_ad_id := nullif(trim(coalesce(NEW.payload->>'external_ad_id', '')), '');
  NEW.eu_reach := coalesce(public.adtrack_safe_bigint(NEW.payload->>'eu_reach'), 0);
  NEW.has_transcript := coalesce(length(v_transcript) > 0, false);
  NEW.has_dedicated_lp := coalesce(public.adtrack_is_dedicated_lp(NEW.landing_page_path, NEW.landing_page_url), false);
  NEW.hook_text := coalesce(v_hook, '');
  NEW.has_hook := coalesce(length(v_hook) >= 8, false);
  NEW.cta_text := coalesce(NEW.payload->>'cta_text', '');
  NEW.is_custom_media := coalesce(public.adtrack_is_custom_media(NEW.brand_id, NEW.payload), false);
  NEW.primary_text_len := coalesce(length(trim(coalesce(NEW.primary_text, ''))), 0);
  NEW.is_dco := coalesce(coalesce(NEW.display_format, '') = 'DCO' OR NEW.primary_text_len < 15, false);
  NEW.is_carousel := coalesce(
    coalesce(NEW.media_type, '') = 'carousel'
    OR (
      coalesce(jsonb_typeof(NEW.payload->'carousel_cards'), '') = 'array'
      AND jsonb_array_length(NEW.payload->'carousel_cards') > 1
    ),
    false
  );
  NEW.platforms := public.adtrack_compute_platforms(NEW.payload);
  NEW.targeted_countries := public.adtrack_compute_countries(NEW.payload);
  NEW.dominant_gender := public.adtrack_compute_dominant_gender(NEW.payload);
  NEW.age_buckets := public.adtrack_compute_age_buckets(NEW.payload);

  IF v_ai IS NOT NULL THEN
    v_ai_tsv :=
      setweight(
        to_tsvector(
          'simple',
          coalesce(v_ai->>'content_style', '') || ' ' ||
          coalesce(v_ai->>'creative_target', '') || ' ' ||
          coalesce(v_ai->>'hook_type', '')
        ),
        'B'
      ) ||
      setweight(
        to_tsvector(
          'simple',
          coalesce(v_ai->>'semantic_summary', '') || ' ' ||
          coalesce(v_ai->>'visual_hook', '')
        ),
        'C'
      );
  END IF;

  NEW.search_tsv := public.adtrack_compute_search_tsv(
    NEW.brand_name,
    NEW.headline,
    NEW.primary_text,
    NEW.extracted_hook,
    NEW.landing_page_path,
    NEW.user_notes,
    NEW.payload
  ) || v_ai_tsv;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. FAST SEMANTIC VECTOR SEARCH RPC (HNSW cosine similarity)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mcp_semantic_search_ads(
  p_query_embedding extensions.vector(768),
  p_brand_id text DEFAULT NULL,
  p_market text DEFAULT NULL,
  p_media_type text DEFAULT NULL,
  p_min_active_days integer DEFAULT NULL,
  p_limit integer DEFAULT 12,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id text,
  brand_id text,
  brand_name text,
  market text,
  media_type text,
  started_running_at timestamptz,
  duplicated_count integer,
  eu_reach bigint,
  has_transcript boolean,
  has_dedicated_lp boolean,
  hook_category text,
  ai_analysis jsonb,
  ai_analyzed_at timestamptz,
  payload jsonb,
  similarity double precision,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
  v_limit integer := least(50, greatest(1, coalesce(p_limit, 12)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_brand_id text := nullif(trim(coalesce(p_brand_id, '')), '');
  v_market text := upper(coalesce(nullif(trim(p_market), ''), 'ALL'));
  v_media text := lower(coalesce(nullif(trim(p_media_type), ''), 'all'));
  v_min_days integer := CASE WHEN p_min_active_days IS NOT NULL AND p_min_active_days > 0 THEN p_min_active_days ELSE NULL END;
BEGIN
  IF p_query_embedding IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH total AS (
    SELECT count(*)::bigint AS cnt
    FROM public.adtrack_ads a
    WHERE a.embedding IS NOT NULL
      AND NOT a.is_custom_media
      AND (v_brand_id IS NULL OR a.brand_id = v_brand_id)
      AND (
        v_market = 'ALL'
        OR v_market = 'GLOBAL'
        OR (v_market = 'DK' AND a.market = 'DK')
        OR (v_market = 'US' AND a.market <> 'DK')
        OR (v_market NOT IN ('ALL', 'GLOBAL', 'DK', 'US') AND a.market = v_market)
      )
      AND (
        v_media = 'all'
        OR (v_media = 'carousel' AND (a.media_type = 'carousel' OR a.is_carousel))
        OR (v_media IN ('video', 'image') AND a.media_type = v_media)
      )
      AND (v_min_days IS NULL OR a.started_running_at <= now() - make_interval(days => v_min_days))
  ),
  nearest AS (
    SELECT
      a.id,
      (1.0e0 - (a.embedding <=> p_query_embedding))::double precision AS sim,
      row_number() OVER (ORDER BY a.embedding <=> p_query_embedding ASC, a.id ASC) AS ord
    FROM public.adtrack_ads a
    WHERE a.embedding IS NOT NULL
      AND NOT a.is_custom_media
      AND (v_brand_id IS NULL OR a.brand_id = v_brand_id)
      AND (
        v_market = 'ALL'
        OR v_market = 'GLOBAL'
        OR (v_market = 'DK' AND a.market = 'DK')
        OR (v_market = 'US' AND a.market <> 'DK')
        OR (v_market NOT IN ('ALL', 'GLOBAL', 'DK', 'US') AND a.market = v_market)
      )
      AND (
        v_media = 'all'
        OR (v_media = 'carousel' AND (a.media_type = 'carousel' OR a.is_carousel))
        OR (v_media IN ('video', 'image') AND a.media_type = v_media)
      )
      AND (v_min_days IS NULL OR a.started_running_at <= now() - make_interval(days => v_min_days))
    ORDER BY a.embedding <=> p_query_embedding ASC, a.id ASC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT
    full_a.id,
    full_a.brand_id,
    full_a.brand_name,
    full_a.market,
    full_a.media_type,
    full_a.started_running_at,
    coalesce(full_a.duplicated_count, 1) AS duplicated_count,
    full_a.eu_reach,
    full_a.has_transcript,
    full_a.has_dedicated_lp,
    full_a.hook_category,
    full_a.ai_analysis,
    full_a.ai_analyzed_at,
    full_a.payload,
    n.sim AS similarity,
    t.cnt AS total_count
  FROM nearest n
  JOIN public.adtrack_ads full_a ON full_a.id = n.id
  CROSS JOIN total t
  ORDER BY n.ord ASC;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. LEAST-PRIVILEGE GRANTS + ANALYZE + POSTGREST SCHEMA RELOAD
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.mcp_semantic_search_ads(extensions.vector, text, text, text, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_semantic_search_ads(extensions.vector, text, text, text, integer, integer, integer) TO service_role, authenticated;

ANALYZE public.adtrack_ads;

NOTIFY pgrst, 'reload schema';
