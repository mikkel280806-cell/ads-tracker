-- =============================================================================
-- Flake AI Enrichment v2 — Rich Creative Taxonomy, Scene Search & Funnel Indexes
-- Zero-downtime additive migration: NEVER drops or renames existing columns.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ADDITIVE TAXONOMY & SCENE SEARCH COLUMNS ON public.adtrack_ads
-- -----------------------------------------------------------------------------
ALTER TABLE public.adtrack_ads
  ADD COLUMN IF NOT EXISTS creative_format text,
  ADD COLUMN IF NOT EXISTS funnel_stage text,
  ADD COLUMN IF NOT EXISTS awareness_level text,
  ADD COLUMN IF NOT EXISTS is_ai_generated text,
  ADD COLUMN IF NOT EXISTS visual_tags text[] NOT NULL DEFAULT '{}'::text[];

-- -----------------------------------------------------------------------------
-- 2. PARTIAL BTREE INDEXES + GIN INDEX ON visual_tags
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_creative_format
  ON public.adtrack_ads (creative_format)
  WHERE creative_format IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_funnel_stage
  ON public.adtrack_ads (funnel_stage)
  WHERE funnel_stage IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_awareness_level
  ON public.adtrack_ads (awareness_level)
  WHERE awareness_level IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_is_ai_generated
  ON public.adtrack_ads (is_ai_generated)
  WHERE is_ai_generated IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_visual_tags_gin
  ON public.adtrack_ads
  USING gin (visual_tags);

-- -----------------------------------------------------------------------------
-- 3. HELPER: SAFE JSONB TEXT-ARRAY EXTRACTION FOR IMMUTABLE FTS / TRIGGER SYNC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adtrack_jsonb_array_to_text_array(p_arr jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN coalesce(jsonb_typeof(p_arr), '') = 'array' THEN
      coalesce(
        ARRAY(
          SELECT lower(btrim(elem))
          FROM jsonb_array_elements_text(p_arr) AS elem
          WHERE btrim(elem) <> ''
        ),
        '{}'::text[]
      )
    ELSE '{}'::text[]
  END;
$$;

CREATE OR REPLACE FUNCTION public.adtrack_funnel_synonyms(p_stage text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE upper(coalesce(btrim(p_stage), ''))
    WHEN 'TOF' THEN 'TOF top of funnel top funnel cold prospecting unaware'
    WHEN 'MOF' THEN 'MOF middle of funnel middle funnel warm consideration'
    WHEN 'BOF' THEN 'BOF bottom of funnel bottom funnel retargeting conversion offer'
    ELSE ''
  END;
$$;

-- -----------------------------------------------------------------------------
-- 4. ENRICH search_tsv COMPUTATION & SYNC TRIGGER WITH V2 TAXONOMY & SCENES
--    Preserves exact 7-argument signature of adtrack_compute_search_tsv.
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
  v_visual_style text := '';
  v_visual_tags text := '';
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

  IF v_ai IS NOT NULL THEN
    IF coalesce(jsonb_typeof(v_ai->'visual_style'), '') = 'array' THEN
      SELECT coalesce(string_agg(elem, ' '), '')
      INTO v_visual_style
      FROM jsonb_array_elements_text(v_ai->'visual_style') AS elem;
    END IF;
    IF coalesce(jsonb_typeof(v_ai->'visual_tags'), '') = 'array' THEN
      SELECT coalesce(string_agg(elem, ' '), '')
      INTO v_visual_tags
      FROM jsonb_array_elements_text(v_ai->'visual_tags') AS elem;
    END IF;
  END IF;

  RETURN
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_brand_name, '') || ' ' ||
        coalesce(p_headline, '') || ' ' ||
        coalesce(v_ai->>'creative_format', '') || ' ' ||
        v_visual_style || ' ' ||
        v_visual_tags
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
        coalesce(v_ai->>'hook_type', '') || ' ' ||
        coalesce(v_ai->>'awareness_level', '') || ' ' ||
        public.adtrack_funnel_synonyms(v_ai->>'funnel_stage')
      ),
      'B'
    ) ||
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_primary_text, '') || ' ' ||
        coalesce(p_payload->>'cta_text', '') || ' ' ||
        coalesce(p_landing_page_path, '') || ' ' ||
        coalesce(v_ai->>'scene_description', '') || ' ' ||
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
  v_visual_style text := '';
  v_visual_tags text := '';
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
    NEW.creative_format := coalesce(
      nullif(btrim(coalesce(NEW.creative_format, '')), ''),
      nullif(btrim(coalesce(v_ai->>'creative_format', '')), '')
    );
    NEW.funnel_stage := coalesce(
      nullif(btrim(coalesce(NEW.funnel_stage, '')), ''),
      nullif(btrim(coalesce(v_ai->>'funnel_stage', '')), '')
    );
    NEW.awareness_level := coalesce(
      nullif(btrim(coalesce(NEW.awareness_level, '')), ''),
      nullif(btrim(coalesce(v_ai->>'awareness_level', '')), '')
    );
    NEW.is_ai_generated := coalesce(
      nullif(btrim(coalesce(NEW.is_ai_generated, '')), ''),
      nullif(btrim(coalesce(v_ai->>'is_ai_generated', '')), '')
    );
    IF coalesce(array_length(NEW.visual_tags, 1), 0) = 0 THEN
      NEW.visual_tags := public.adtrack_jsonb_array_to_text_array(v_ai->'visual_tags');
    END IF;

    v_visual_style := array_to_string(public.adtrack_jsonb_array_to_text_array(v_ai->'visual_style'), ' ');
    v_visual_tags := array_to_string(
      CASE
        WHEN coalesce(array_length(NEW.visual_tags, 1), 0) > 0 THEN NEW.visual_tags
        ELSE public.adtrack_jsonb_array_to_text_array(v_ai->'visual_tags')
      END,
      ' '
    );

    v_ai_tsv :=
      setweight(
        to_tsvector(
          'simple',
          coalesce(NEW.creative_format, '') || ' ' ||
          v_visual_style || ' ' ||
          v_visual_tags
        ),
        'A'
      ) ||
      setweight(
        to_tsvector(
          'simple',
          coalesce(v_ai->>'content_style', '') || ' ' ||
          coalesce(v_ai->>'creative_target', '') || ' ' ||
          coalesce(v_ai->>'hook_type', '') || ' ' ||
          coalesce(NEW.awareness_level, '') || ' ' ||
          public.adtrack_funnel_synonyms(NEW.funnel_stage)
        ),
        'B'
      ) ||
      setweight(
        to_tsvector(
          'simple',
          coalesce(v_ai->>'scene_description', '') || ' ' ||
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
-- 5. UPGRADE mcp_semantic_search_ads WITH OPTIONAL FORMAT/FUNNEL/AWARENESS FILTERS
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.mcp_semantic_search_ads(
  extensions.vector,
  text,
  text,
  text,
  integer,
  integer,
  integer
);

CREATE OR REPLACE FUNCTION public.mcp_semantic_search_ads(
  p_query_embedding extensions.vector(768),
  p_brand_id text DEFAULT NULL,
  p_market text DEFAULT NULL,
  p_media_type text DEFAULT NULL,
  p_min_active_days integer DEFAULT NULL,
  p_limit integer DEFAULT 12,
  p_offset integer DEFAULT 0,
  p_creative_format text DEFAULT NULL,
  p_funnel_stage text DEFAULT NULL,
  p_awareness_level text DEFAULT NULL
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
  v_creative_format text := lower(nullif(trim(coalesce(p_creative_format, '')), ''));
  v_funnel_stage text := upper(nullif(trim(coalesce(p_funnel_stage, '')), ''));
  v_awareness_level text := lower(nullif(trim(coalesce(p_awareness_level, '')), ''));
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
      AND (
        v_creative_format IS NULL
        OR v_creative_format = 'all'
        OR lower(coalesce(a.creative_format, '')) = v_creative_format
      )
      AND (
        v_funnel_stage IS NULL
        OR v_funnel_stage = 'ALL'
        OR upper(coalesce(a.funnel_stage, '')) = v_funnel_stage
      )
      AND (
        v_awareness_level IS NULL
        OR v_awareness_level = 'all'
        OR lower(coalesce(a.awareness_level, '')) = v_awareness_level
      )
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
      AND (
        v_creative_format IS NULL
        OR v_creative_format = 'all'
        OR lower(coalesce(a.creative_format, '')) = v_creative_format
      )
      AND (
        v_funnel_stage IS NULL
        OR v_funnel_stage = 'ALL'
        OR upper(coalesce(a.funnel_stage, '')) = v_funnel_stage
      )
      AND (
        v_awareness_level IS NULL
        OR v_awareness_level = 'all'
        OR lower(coalesce(a.awareness_level, '')) = v_awareness_level
      )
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

REVOKE ALL ON FUNCTION public.mcp_semantic_search_ads(
  extensions.vector,
  text,
  text,
  text,
  integer,
  integer,
  integer,
  text,
  text,
  text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.mcp_semantic_search_ads(
  extensions.vector,
  text,
  text,
  text,
  integer,
  integer,
  integer,
  text,
  text,
  text
) TO service_role, authenticated;

ANALYZE public.adtrack_ads;

NOTIFY pgrst, 'reload schema';
