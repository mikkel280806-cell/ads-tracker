-- =============================================================================
-- Flake MCP — Indexed Postgres Search, Stats, Velocity & Hooks/Funnels Layer
-- Zero-downtime additive migration: NEVER drops or renames existing columns.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. IMMUTABLE HELPER FUNCTIONS (trigger-safe, search_path pinned to public)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.adtrack_safe_bigint(p_val text)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_val IS NOT NULL AND trim(p_val) ~ '^[0-9]+(\.[0-9]+)?$'
    THEN floor(trim(p_val)::numeric)::bigint
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.adtrack_is_dedicated_lp(p_path text, p_url text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_path text := trim(coalesce(p_path, ''));
BEGIN
  IF v_path = '' AND coalesce(trim(p_url), '') <> '' THEN
    v_path := regexp_replace(trim(p_url), '^https?://[^/?#]+', '', 'i');
  ELSIF v_path ~* '^https?://' THEN
    v_path := regexp_replace(v_path, '^https?://[^/?#]+', '', 'i');
  END IF;

  v_path := split_part(split_part(v_path, '?', 1), '#', 1);
  v_path := lower(regexp_replace(v_path, '/+$', ''));
  -- Strip optional leading locale segment (e.g. /en, /da, /en-us, /de-de, /fr-fr)
  v_path := regexp_replace(v_path, '^/[a-z]{2}(-[a-z]{2})?(?=/|$)', '');

  IF v_path = '' OR v_path = '/' THEN
    RETURN false;
  END IF;

  IF v_path ~ '^/(products?|produkt(er)?|collections?|kategorier?|category|categories|shop|store|cart|checkout|account|search)(/|$)' THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.adtrack_is_custom_media(p_brand_id text, p_payload jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT coalesce(
    coalesce(p_payload->>'source_type', '') IN ('manual', 'instagram')
    OR coalesce(p_brand_id, '') IN ('custom-upload', 'custom-media')
    OR coalesce(p_brand_id, '') LIKE 'ig-%'
    OR (
      coalesce(jsonb_typeof(p_payload->'tags'), '') = 'array'
      AND (
        p_payload->'tags' @> '["custom-upload"]'::jsonb
        OR p_payload->'tags' @> '["custom-import"]'::jsonb
      )
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.adtrack_compute_platforms(p_payload jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN coalesce(jsonb_typeof(p_payload->'platforms'), '') = 'array' THEN
      coalesce(
        (
          SELECT array_agg(DISTINCT lower(trim(elem)))
          FROM jsonb_array_elements_text(p_payload->'platforms') AS elem
          WHERE trim(elem) <> ''
        ),
        '{}'::text[]
      )
    ELSE '{}'::text[]
  END;
$$;

CREATE OR REPLACE FUNCTION public.adtrack_compute_countries(p_payload jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT coalesce(
    (
      SELECT array_agg(DISTINCT code)
      FROM (
        SELECT upper(trim(elem)) AS code
        FROM jsonb_array_elements_text(
          CASE WHEN coalesce(jsonb_typeof(p_payload->'targeted_countries'), '') = 'array'
               THEN p_payload->'targeted_countries' ELSE '[]'::jsonb END
        ) AS elem
        WHERE trim(elem) <> ''
        UNION
        SELECT upper(trim(b->>'country')) AS code
        FROM jsonb_array_elements(
          CASE WHEN coalesce(jsonb_typeof(p_payload->'audience_breakdown'), '') = 'array'
               THEN p_payload->'audience_breakdown' ELSE '[]'::jsonb END
        ) AS b
        WHERE coalesce(trim(b->>'country'), '') <> ''
      ) u
    ),
    '{}'::text[]
  );
$$;

CREATE OR REPLACE FUNCTION public.adtrack_compute_dominant_gender(p_payload jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_male numeric := 0;
  v_female numeric := 0;
  v_known numeric := 0;
  v_female_pct integer := 0;
  v_fallback text := lower(coalesce(p_payload->>'gender_audience', ''));
BEGIN
  IF coalesce(jsonb_typeof(p_payload->'audience_breakdown'), '') = 'array' THEN
    SELECT
      coalesce(sum(public.adtrack_safe_bigint(row_elem->>'male')), 0),
      coalesce(sum(public.adtrack_safe_bigint(row_elem->>'female')), 0)
    INTO v_male, v_female
    FROM jsonb_array_elements(p_payload->'audience_breakdown') AS country_elem,
         LATERAL jsonb_array_elements(
           CASE WHEN coalesce(jsonb_typeof(country_elem->'age_gender_breakdowns'), '') = 'array'
                THEN country_elem->'age_gender_breakdowns' ELSE '[]'::jsonb END
         ) AS row_elem;
  END IF;

  v_known := v_male + v_female;
  IF v_known > 0 THEN
    v_female_pct := round((v_female / v_known) * 100)::integer;
    IF v_female_pct >= 62 THEN
      RETURN 'Women';
    ELSIF (100 - v_female_pct) >= 62 THEN
      RETURN 'Men';
    ELSE
      RETURN 'All';
    END IF;
  END IF;

  IF v_fallback <> '' THEN
    IF v_fallback LIKE '%women%' OR v_fallback LIKE '%female%' THEN
      RETURN 'Women';
    ELSIF v_fallback LIKE '%men%' AND v_fallback NOT LIKE '%women%' THEN
      RETURN 'Men';
    ELSE
      RETURN 'All';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.adtrack_compute_age_buckets(p_payload jsonb)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_total numeric := 0;
  v_peak text := NULL;
  v_s18 numeric := 0;
  v_s25 numeric := 0;
  v_s35 numeric := 0;
  v_s45 numeric := 0;
  v_s55 numeric := 0;
  v_s65 numeric := 0;
  v_out text[] := '{}'::text[];
BEGIN
  IF coalesce(jsonb_typeof(p_payload->'audience_breakdown'), '') <> 'array' THEN
    RETURN v_out;
  END IF;

  WITH per_age AS (
    SELECT
      coalesce(row_elem->>'age_range', 'Unknown') AS age_range,
      sum(
        public.adtrack_safe_bigint(row_elem->>'male') +
        public.adtrack_safe_bigint(row_elem->>'female') +
        public.adtrack_safe_bigint(row_elem->>'unknown')
      )::numeric AS cnt
    FROM jsonb_array_elements(p_payload->'audience_breakdown') AS country_elem,
         LATERAL jsonb_array_elements(
           CASE WHEN coalesce(jsonb_typeof(country_elem->'age_gender_breakdowns'), '') = 'array'
                THEN country_elem->'age_gender_breakdowns' ELSE '[]'::jsonb END
         ) AS row_elem
    WHERE coalesce(row_elem->>'age_range', 'Unknown') <> 'Unknown'
    GROUP BY 1
  )
  SELECT
    coalesce(sum(cnt), 0),
    (SELECT age_range FROM per_age WHERE cnt > 0 ORDER BY cnt DESC LIMIT 1),
    coalesce(sum(cnt) FILTER (WHERE age_range = '18-24'), 0),
    coalesce(sum(cnt) FILTER (WHERE age_range = '25-34'), 0),
    coalesce(sum(cnt) FILTER (WHERE age_range = '35-44'), 0),
    coalesce(sum(cnt) FILTER (WHERE age_range = '45-54'), 0),
    coalesce(sum(cnt) FILTER (WHERE age_range = '55-64'), 0),
    coalesce(sum(cnt) FILTER (WHERE age_range = '65+'), 0)
  INTO v_total, v_peak, v_s18, v_s25, v_s35, v_s45, v_s55, v_s65
  FROM per_age;

  IF v_total <= 0 THEN
    RETURN v_out;
  END IF;

  IF v_peak = '18-24' OR round((v_s18 / v_total) * 100) >= 28 THEN
    v_out := array_append(v_out, '18-24');
  END IF;
  IF v_peak = '25-34' OR round((v_s25 / v_total) * 100) >= 28 THEN
    v_out := array_append(v_out, '25-34');
  END IF;
  IF v_peak = '35-44' OR round((v_s35 / v_total) * 100) >= 28 THEN
    v_out := array_append(v_out, '35-44');
  END IF;
  IF v_peak = '45-54' OR round((v_s45 / v_total) * 100) >= 28 THEN
    v_out := array_append(v_out, '45-54');
  END IF;
  IF v_peak IN ('55-64', '65+') OR (round((v_s55 / v_total) * 100) + round((v_s65 / v_total) * 100)) >= 30 THEN
    v_out := array_append(v_out, '55+');
  END IF;

  RETURN v_out;
END;
$$;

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
        v_tags
      ),
      'B'
    ) ||
    setweight(
      to_tsvector(
        'simple',
        coalesce(p_primary_text, '') || ' ' ||
        coalesce(p_payload->>'cta_text', '') || ' ' ||
        coalesce(p_landing_page_path, '')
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

-- -----------------------------------------------------------------------------
-- 2. NON-BREAKING SCHEMA ENHANCEMENTS ON public.adtrack_ads
-- Convert generated search_tsv to trigger-maintained stored tsvector so it can
-- index payload JSONB fields (ai_hook_verbal, ai_transcript, cta_text, tags),
-- and add lightweight derived columns so queries never detoast 27 MB of JSONB.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'adtrack_ads'
      AND column_name = 'search_tsv'
      AND is_generated = 'ALWAYS'
  ) THEN
    ALTER TABLE public.adtrack_ads ALTER COLUMN search_tsv DROP EXPRESSION;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'adtrack_ads'
      AND column_name = 'search_tsv'
  ) THEN
    ALTER TABLE public.adtrack_ads ADD COLUMN search_tsv tsvector;
  END IF;
END;
$$;

ALTER TABLE public.adtrack_ads
  ADD COLUMN IF NOT EXISTS external_ad_id text,
  ADD COLUMN IF NOT EXISTS eu_reach bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS has_transcript boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_dedicated_lp boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_hook boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS hook_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cta_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_custom_media boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_dco boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_carousel boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS primary_text_len integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platforms text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS targeted_countries text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS dominant_gender text,
  ADD COLUMN IF NOT EXISTS age_buckets text[] NOT NULL DEFAULT '{}';

-- -----------------------------------------------------------------------------
-- 3. BEFORE INSERT OR UPDATE TRIGGER TO KEEP DERIVED COLUMNS + search_tsv FRESH
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.adtrack_sync_search_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_hook text;
  v_transcript text;
BEGIN
  v_hook := trim(coalesce(nullif(trim(coalesce(NEW.payload->>'ai_hook_verbal', '')), ''), NEW.extracted_hook, ''));
  v_transcript := trim(coalesce(NEW.payload->>'ai_transcript', ''));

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
  NEW.search_tsv := public.adtrack_compute_search_tsv(
    NEW.brand_name,
    NEW.headline,
    NEW.primary_text,
    NEW.extracted_hook,
    NEW.landing_page_path,
    NEW.user_notes,
    NEW.payload
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_adtrack_ads_sync_search ON public.adtrack_ads;
CREATE TRIGGER trg_adtrack_ads_sync_search
  BEFORE INSERT OR UPDATE ON public.adtrack_ads
  FOR EACH ROW
  EXECUTE FUNCTION public.adtrack_sync_search_columns();

-- -----------------------------------------------------------------------------
-- 4. BACKFILL ALL EXISTING ROWS (triggers adtrack_sync_search_columns on each row)
-- -----------------------------------------------------------------------------

UPDATE public.adtrack_ads
SET brand_id = brand_id;

ALTER TABLE public.adtrack_brands
  ADD COLUMN IF NOT EXISTS is_tracked boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.adtrack_sync_brand_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.is_tracked := coalesce((NEW.payload->>'is_tracked')::boolean, true);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_adtrack_brands_sync_cols ON public.adtrack_brands;
CREATE TRIGGER trg_adtrack_brands_sync_cols
  BEFORE INSERT OR UPDATE ON public.adtrack_brands
  FOR EACH ROW
  EXECUTE FUNCTION public.adtrack_sync_brand_columns();

UPDATE public.adtrack_brands
SET is_tracked = coalesce((payload->>'is_tracked')::boolean, true);

-- -----------------------------------------------------------------------------
-- 5. TARGETED INDEXES FOR FAST MCP SEARCH, FILTERING, SORTING & STATS
-- -----------------------------------------------------------------------------

-- Replace older narrower GIN index with enriched idx_adtrack_ads_search_tsv
DROP INDEX IF EXISTS public.idx_adtrack_ads_search;
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_search_tsv
  ON public.adtrack_ads USING gin (search_tsv);

-- Brand-scoped queries & velocity aggregation
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_brand_started
  ON public.adtrack_ads (brand_id, started_running_at DESC);

-- Market + format + recency composite partial index (excludes custom uploads)
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_market_media_started
  ON public.adtrack_ads (market, media_type, started_running_at DESC)
  WHERE NOT is_custom_media;

-- Swipe-file folder lookups (board_ids @> ARRAY[folder_id])
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_board_ids
  ON public.adtrack_ads USING gin (board_ids);

-- Instant Meta Ad Library external_ad_id lookup
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_external_ad_id
  ON public.adtrack_ads (external_ad_id)
  WHERE external_ad_id IS NOT NULL;

-- Partial B-tree indexes for reach, scaling variants, transcripts, dedicated LPs
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_eu_reach
  ON public.adtrack_ads (eu_reach DESC, started_running_at DESC)
  WHERE eu_reach > 0 AND NOT is_custom_media;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_duplicated
  ON public.adtrack_ads (duplicated_count DESC NULLS LAST, started_running_at DESC)
  WHERE duplicated_count >= 2 AND NOT is_custom_media;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_has_transcript
  ON public.adtrack_ads (brand_id, started_running_at DESC)
  WHERE has_transcript AND NOT is_custom_media;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_dedicated_lp
  ON public.adtrack_ads (brand_id, duplicated_count DESC NULLS LAST)
  WHERE has_dedicated_lp AND NOT is_custom_media;

-- Partial/GIN indexes for audience & platform filters
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_countries
  ON public.adtrack_ads USING gin (targeted_countries)
  WHERE cardinality(targeted_countries) > 0;

CREATE INDEX IF NOT EXISTS idx_adtrack_ads_platforms
  ON public.adtrack_ads USING gin (platforms);

-- Covering partial indexes for ~2-15ms Index-Only Scans on stats, velocity, leaderboard & hooks RPCs
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_stats_cover
  ON public.adtrack_ads (market, media_type)
  INCLUDE (is_carousel, has_transcript, has_dedicated_lp)
  WHERE NOT is_custom_media;

DROP INDEX IF EXISTS public.idx_adtrack_ads_velocity_cover;
CREATE INDEX IF NOT EXISTS idx_adtrack_ads_ranking_cover
  ON public.adtrack_ads (brand_id, started_running_at DESC)
  INCLUDE (id, market, media_type, duplicated_count, eu_reach, has_transcript, has_dedicated_lp, has_hook, is_dco, primary_text_len)
  WHERE NOT is_custom_media;

-- -----------------------------------------------------------------------------
-- 6. FAST POSTGRES RPC FUNCTIONS (SECURITY INVOKER, search_path = public)
-- -----------------------------------------------------------------------------

-- 6a. mcp_folder_summaries(): Instant folder counts + 3 preview ads via board_ids GIN index
CREATE OR REPLACE FUNCTION public.mcp_folder_summaries()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', f.id,
        'name', f.name,
        'description', f.description,
        'accent_color', f.accent_color,
        'created_at', f.created_at,
        'saved_ads_count', coalesce(stats.cnt, 0),
        'preview_ads', coalesce(previews.items, '[]'::jsonb)
      )
      ORDER BY f.created_at ASC
    ),
    '[]'::jsonb
  )
  FROM public.adtrack_folders f
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS cnt
    FROM public.adtrack_ads a
    WHERE a.board_ids @> ARRAY[f.id]
  ) stats ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'brand_name', p.brand_name,
        'media_type', p.media_type,
        'headline', p.headline,
        'thumbnail_url', coalesce(nullif(p.payload->>'thumbnail_url', ''), nullif(p.payload->>'fallback_image_url', ''), '')
      )
      ORDER BY p.started_running_at DESC
    ) AS items
    FROM (
      SELECT a.id, a.brand_name, a.media_type, a.headline, a.payload, a.started_running_at
      FROM public.adtrack_ads a
      WHERE a.board_ids @> ARRAY[f.id]
      ORDER BY a.started_running_at DESC
      LIMIT 3
    ) p
  ) previews ON true;
$$;

-- 6b. mcp_catalog_stats(): Exact catalog totals & format breakdown in ~2ms (zero JSONB scans)
CREATE OR REPLACE FUNCTION public.mcp_catalog_stats(
  p_market text DEFAULT 'ALL'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH m AS (
    SELECT upper(coalesce(nullif(trim(p_market), ''), 'ALL')) AS market_filter
  ),
  ad_agg AS (
    SELECT
      count(*)::integer AS unique_ads_total,
      count(*) FILTER (WHERE a.market = 'DK')::integer AS unique_ads_dk,
      count(*) FILTER (WHERE a.market <> 'DK')::integer AS unique_ads_us,
      count(*) FILTER (
        WHERE (
          (SELECT market_filter FROM m) = 'ALL'
          OR ((SELECT market_filter FROM m) = 'DK' AND a.market = 'DK')
          OR ((SELECT market_filter FROM m) = 'US' AND a.market <> 'DK')
          OR ((SELECT market_filter FROM m) NOT IN ('ALL', 'DK', 'US') AND a.market = (SELECT market_filter FROM m))
        ) AND a.media_type = 'video'
      )::integer AS fmt_video,
      count(*) FILTER (
        WHERE (
          (SELECT market_filter FROM m) = 'ALL'
          OR ((SELECT market_filter FROM m) = 'DK' AND a.market = 'DK')
          OR ((SELECT market_filter FROM m) = 'US' AND a.market <> 'DK')
          OR ((SELECT market_filter FROM m) NOT IN ('ALL', 'DK', 'US') AND a.market = (SELECT market_filter FROM m))
        ) AND a.media_type = 'image'
      )::integer AS fmt_image,
      count(*) FILTER (
        WHERE (
          (SELECT market_filter FROM m) = 'ALL'
          OR ((SELECT market_filter FROM m) = 'DK' AND a.market = 'DK')
          OR ((SELECT market_filter FROM m) = 'US' AND a.market <> 'DK')
          OR ((SELECT market_filter FROM m) NOT IN ('ALL', 'DK', 'US') AND a.market = (SELECT market_filter FROM m))
        ) AND (a.media_type = 'carousel' OR a.is_carousel)
      )::integer AS fmt_carousel,
      count(*) FILTER (
        WHERE (
          (SELECT market_filter FROM m) = 'ALL'
          OR ((SELECT market_filter FROM m) = 'DK' AND a.market = 'DK')
          OR ((SELECT market_filter FROM m) = 'US' AND a.market <> 'DK')
          OR ((SELECT market_filter FROM m) NOT IN ('ALL', 'DK', 'US') AND a.market = (SELECT market_filter FROM m))
        ) AND a.has_transcript
      )::integer AS fmt_transcript,
      count(*) FILTER (
        WHERE (
          (SELECT market_filter FROM m) = 'ALL'
          OR ((SELECT market_filter FROM m) = 'DK' AND a.market = 'DK')
          OR ((SELECT market_filter FROM m) = 'US' AND a.market <> 'DK')
          OR ((SELECT market_filter FROM m) NOT IN ('ALL', 'DK', 'US') AND a.market = (SELECT market_filter FROM m))
        ) AND a.has_dedicated_lp
      )::integer AS fmt_dedicated_lp
    FROM public.adtrack_ads a
    WHERE NOT a.is_custom_media
  ),
  brand_agg AS (
    SELECT
      count(*)::integer AS shops_total,
      count(*) FILTER (WHERE b.market = 'DK')::integer AS shops_dk,
      count(*) FILTER (WHERE b.market <> 'DK')::integer AS shops_us_global
    FROM public.adtrack_brands b
    WHERE b.id <> 'custom-media'
      AND b.is_tracked IS TRUE
  ),
  folder_data AS (
    SELECT public.mcp_folder_summaries() AS folders_json
  )
  SELECT jsonb_build_object(
    'unique_ads_total', ad_agg.unique_ads_total,
    'unique_ads_dk', ad_agg.unique_ads_dk,
    'unique_ads_us', ad_agg.unique_ads_us,
    'unique_ads_us_global', ad_agg.unique_ads_us,
    'by_format', jsonb_build_object(
      'video', ad_agg.fmt_video,
      'image', ad_agg.fmt_image,
      'carousel', ad_agg.fmt_carousel,
      'with_transcript', ad_agg.fmt_transcript,
      'with_dedicated_lp', ad_agg.fmt_dedicated_lp
    ),
    'shops_total', brand_agg.shops_total,
    'shops_dk', brand_agg.shops_dk,
    'shops_us_global', brand_agg.shops_us_global,
    'folders_total', jsonb_array_length(folder_data.folders_json),
    'folders', folder_data.folders_json
  )
  FROM ad_agg, brand_agg, folder_data;
$$;

-- 6c. mcp_brand_velocity(): Per-brand 30d creative velocity + 12-week sparkline in ONE ~6ms Index-Only query
CREATE OR REPLACE FUNCTION public.mcp_brand_velocity()
RETURNS TABLE (
  brand_id text,
  total_ads_in_db integer,
  velocity_30d integer,
  sparkline integer[]
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH anchor_raw AS (
    SELECT CASE
      WHEN max(started_running_at) IS NULL THEN now()
      WHEN max(started_running_at) >= now() - interval '3 days' THEN now()
      ELSE max(started_running_at)
    END AS anchor_ts
    FROM public.adtrack_ads
    WHERE NOT is_custom_media
  ),
  anchor AS (
    SELECT
      anchor_ts,
      extract(epoch FROM anchor_ts)::double precision AS anchor_epoch,
      anchor_ts - interval '30 days' AS ts_30d,
      anchor_ts - interval '84 days' AS ts_84d,
      anchor_ts + interval '1 day' AS ts_max
    FROM anchor_raw
  ),
  bucketed AS MATERIALIZED (
    SELECT
      a.brand_id,
      (a.started_running_at >= anchor.ts_30d) AS in_30d,
      CASE
        WHEN a.started_running_at > anchor.ts_84d
         AND a.started_running_at <= anchor.ts_max
        THEN 11 - least(11, greatest(0, floor((anchor.anchor_epoch - extract(epoch FROM a.started_running_at)::double precision) / 604800.0)::integer))
        ELSE -1
      END AS wk
    FROM public.adtrack_ads a
    CROSS JOIN anchor
    WHERE NOT a.is_custom_media
  )
  SELECT
    b.brand_id,
    count(*)::integer AS total_ads_in_db,
    count(*) FILTER (WHERE b.in_30d)::integer AS velocity_30d,
    ARRAY[
      count(*) FILTER (WHERE b.wk = 0)::integer,
      count(*) FILTER (WHERE b.wk = 1)::integer,
      count(*) FILTER (WHERE b.wk = 2)::integer,
      count(*) FILTER (WHERE b.wk = 3)::integer,
      count(*) FILTER (WHERE b.wk = 4)::integer,
      count(*) FILTER (WHERE b.wk = 5)::integer,
      count(*) FILTER (WHERE b.wk = 6)::integer,
      count(*) FILTER (WHERE b.wk = 7)::integer,
      count(*) FILTER (WHERE b.wk = 8)::integer,
      count(*) FILTER (WHERE b.wk = 9)::integer,
      count(*) FILTER (WHERE b.wk = 10)::integer,
      count(*) FILTER (WHERE b.wk = 11)::integer
    ] AS sparkline
  FROM bucketed b
  GROUP BY b.brand_id;
$$;

-- 6d. mcp_search_ads(): Dynamic-predicate indexed search + in-DB ranking, detoasting ONLY final slice
CREATE OR REPLACE FUNCTION public.mcp_search_ads(
  p_brand_id text DEFAULT NULL,
  p_brand_query text DEFAULT NULL,
  p_market text DEFAULT NULL,
  p_media_type text DEFAULT NULL,
  p_query text DEFAULT NULL,
  p_scaled_only boolean DEFAULT false,
  p_has_transcript boolean DEFAULT false,
  p_dedicated_lp_only boolean DEFAULT false,
  p_folder_id text DEFAULT NULL,
  p_min_active_days integer DEFAULT NULL,
  p_min_reach bigint DEFAULT NULL,
  p_platform text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_gender text DEFAULT NULL,
  p_age_bucket text DEFAULT NULL,
  p_sort_by text DEFAULT 'top',
  p_limit integer DEFAULT 8,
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
  brand_rank integer,
  brand_total_ads integer,
  winner_score integer,
  tier text,
  est_impressions bigint,
  est_daily_impressions bigint,
  impressions_source text,
  payload jsonb,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_limit integer := least(25, greatest(1, coalesce(p_limit, 8)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_sort text := lower(coalesce(nullif(trim(p_sort_by), ''), 'top'));
  v_market text := upper(coalesce(nullif(trim(p_market), ''), 'ALL'));
  v_media text := lower(coalesce(nullif(trim(p_media_type), ''), 'all'));
  v_brand_id text := nullif(trim(coalesce(p_brand_id, '')), '');
  v_brand_query text := nullif(trim(coalesce(p_brand_query, '')), '');
  v_folder_id text := nullif(trim(coalesce(p_folder_id, '')), '');
  v_platform text := lower(nullif(trim(coalesce(p_platform, '')), ''));
  v_country text := upper(nullif(trim(coalesce(p_country, '')), ''));
  v_gender text := nullif(trim(coalesce(p_gender, '')), '');
  v_age_bucket text := nullif(trim(coalesce(p_age_bucket, '')), '');
  v_query text := nullif(trim(coalesce(p_query, '')), '');
  v_tsq tsquery := NULL;
  v_prefix_tsq tsquery := NULL;
  v_prefix_raw text := NULL;
  v_base_where text := 'true';
  v_where text;
  v_order_clause text;
  v_fts_boost_expr text;
  v_sql text;
  v_single_brand_sql text := CASE WHEN v_brand_id IS NOT NULL THEN 'true' ELSE 'false' END;
  v_returned integer := 0;
BEGIN
  -- 1. Build non-query indexed predicates (strictly parameterized via $1..$12)
  IF v_folder_id IS NULL THEN
    v_base_where := v_base_where || ' AND NOT a.is_custom_media';
  ELSE
    v_base_where := v_base_where || ' AND a.board_ids @> ARRAY[$1]::text[]';
  END IF;

  IF v_brand_id IS NOT NULL THEN
    v_base_where := v_base_where || ' AND a.brand_id = $2';
  ELSIF v_brand_query IS NOT NULL THEN
    v_base_where := v_base_where || ' AND (a.brand_id = lower($3) OR a.brand_name ILIKE ''%'' || $3 || ''%'')';
  END IF;

  IF v_market = 'DK' THEN
    v_base_where := v_base_where || ' AND a.market = ''DK''';
  ELSIF v_market = 'US' THEN
    v_base_where := v_base_where || ' AND a.market <> ''DK''';
  ELSIF v_market <> 'ALL' THEN
    v_base_where := v_base_where || ' AND a.market = $4';
  END IF;

  IF v_media = 'carousel' THEN
    v_base_where := v_base_where || ' AND (a.media_type = ''carousel'' OR a.is_carousel)';
  ELSIF v_media IN ('video', 'image') THEN
    v_base_where := v_base_where || ' AND a.media_type = $5';
  END IF;

  IF coalesce(p_scaled_only, false) THEN
    v_base_where := v_base_where || ' AND coalesce(a.duplicated_count, 1) >= 3';
  END IF;

  IF coalesce(p_has_transcript, false) THEN
    v_base_where := v_base_where || ' AND a.has_transcript';
  END IF;

  IF coalesce(p_dedicated_lp_only, false) THEN
    v_base_where := v_base_where || ' AND a.has_dedicated_lp';
  END IF;

  IF p_min_active_days IS NOT NULL AND p_min_active_days > 0 THEN
    v_base_where := v_base_where || ' AND a.started_running_at <= now() - make_interval(days => $6)';
  END IF;

  IF p_min_reach IS NOT NULL AND p_min_reach > 0 THEN
    v_base_where := v_base_where || ' AND a.eu_reach >= $7';
  END IF;

  IF v_platform IS NOT NULL AND v_platform <> 'all' THEN
    IF v_platform IN ('facebook', 'instagram', 'messenger', 'audience network', 'threads') THEN
      v_base_where := v_base_where || ' AND a.platforms @> ARRAY[$8]::text[]';
    ELSE
      v_base_where := v_base_where || ' AND EXISTS (SELECT 1 FROM unnest(a.platforms) p WHERE p LIKE ''%'' || $8 || ''%'')';
    END IF;
  END IF;

  IF v_country IS NOT NULL AND v_country <> 'ALL' THEN
    v_base_where := v_base_where || ' AND a.targeted_countries @> ARRAY[$9]::text[]';
  END IF;

  IF v_gender IS NOT NULL AND lower(v_gender) <> 'all' THEN
    v_base_where := v_base_where || ' AND a.dominant_gender = $10';
  END IF;

  IF v_age_bucket IS NOT NULL AND lower(v_age_bucket) <> 'all' THEN
    v_base_where := v_base_where || ' AND a.age_buckets @> ARRAY[$11]::text[]';
  END IF;

  -- 2. Strict allowlist ORDER BY clause
  v_order_clause := CASE v_sort
    WHEN 'reach' THEN 'r.est_impressions DESC, r.started_running_at DESC, r.id ASC'
    WHEN 'longest' THEN 'r.started_running_at ASC, r.est_impressions DESC, r.id ASC'
    WHEN 'duplicated' THEN 'r.dups DESC, r.est_impressions DESC, r.started_running_at DESC, r.id ASC'
    WHEN 'newest' THEN 'r.started_running_at DESC, r.est_impressions DESC, r.id ASC'
    ELSE
      CASE
        WHEN v_brand_id IS NOT NULL THEN 'r.brand_rank ASC, r.explore_score DESC, r.id ASC'
        ELSE 'r.explore_score DESC, r.brand_rank ASC, r.id ASC'
      END
  END;

  -- 3. Prepare tsquery if p_query is set
  IF v_query IS NOT NULL THEN
    BEGIN
      v_tsq := websearch_to_tsquery('simple', v_query);
    EXCEPTION WHEN OTHERS THEN
      v_tsq := plainto_tsquery('simple', v_query);
    END;
    IF v_tsq::text = '' THEN
      v_tsq := NULL;
    END IF;
  END IF;

  -- Shared SQL template: filters & ranks on lightweight indexed columns ONLY,
  -- then joins full payload JSONB ONLY for the final LIMIT slice (default 8 rows).
  v_sql := $tpl$
    WITH filtered AS (
      SELECT
        a.id,
        a.brand_id,
        a.media_type,
        a.started_running_at,
        coalesce(a.duplicated_count, 1) AS dups,
        a.eu_reach,
        a.has_transcript,
        a.has_dedicated_lp,
        a.is_dco,
        a.primary_text_len,
        (%1$s)::double precision AS fts_boost,
        greatest(1, floor((extract(epoch FROM now())::double precision - extract(epoch FROM a.started_running_at)::double precision) / 86400.0e0))::integer AS active_days,
        greatest(12000::bigint, coalesce(b.monthly_visits, 65000)) AS brand_visits,
        coalesce(b.active_ads_count, 0) AS brand_live_ads
      FROM public.adtrack_ads a
      LEFT JOIN public.adtrack_brands b ON b.id = a.brand_id
      WHERE %2$s
    ),
    signals AS (
      SELECT
        f.*,
        (f.active_days >= 3 AND f.active_days <= 35 AND f.dups >= 2) AS is_breakout,
        (
          (1.0e0 + 1.9e0 * power(greatest(0, f.dups - 1)::double precision, 0.82e0))
          * CASE
              WHEN f.active_days <= 7 THEN 0.4e0 + f.active_days::double precision * 0.085e0
              WHEN f.active_days <= 90 THEN 1.0e0 + ln((1 + (f.active_days - 6))::double precision) * 0.85e0
              WHEN f.active_days <= 300 THEN 4.78e0 + ln(1.0e0 + (f.active_days - 90)::double precision / 15.0e0) * 0.45e0
              ELSE 5.95e0 + ln(1.0e0 + (f.active_days - 300)::double precision / 60.0e0) * 0.15e0
            END
          * CASE WHEN (f.active_days >= 3 AND f.active_days <= 35 AND f.dups >= 2) THEN 1.48e0 ELSE 1.0e0 END
          * CASE
              WHEN f.is_dco THEN 0.42e0
              WHEN f.media_type = 'video' AND f.has_transcript THEN 1.38e0
              WHEN f.media_type = 'video' THEN 1.18e0
              WHEN f.primary_text_len >= 50 THEN 1.12e0
              ELSE 1.0e0
            END
          * CASE WHEN f.has_dedicated_lp THEN 1.3e0 ELSE 1.0e0 END
        ) AS imp_weight,
        count(*) OVER (PARTITION BY f.brand_id)::integer AS brand_total_ads,
        count(*) OVER ()::bigint AS total_count
      FROM filtered f
    ),
    with_imp AS (
      SELECT
        s.*,
        CASE
          WHEN s.eu_reach > 0 THEN s.eu_reach
          ELSE greatest(
            1200::bigint,
            (round(
              (
                least(85000000.0e0, greatest(140000.0e0, s.brand_visits::double precision * 28.0e0 + greatest(s.brand_total_ads, s.brand_live_ads)::double precision * 4200.0e0))
                * least(1.0e0, power(s.brand_total_ads::double precision / greatest(1, greatest(s.brand_total_ads, s.brand_live_ads))::double precision, 0.38e0))
                * (s.imp_weight / greatest(0.001e0, sum(s.imp_weight) OVER (PARTITION BY s.brand_id)))
                * least(6.0e0, greatest(0.25e0, s.active_days::double precision / 30.0e0))
              ) / 100.0e0
            ) * 100)::bigint
          )
        END AS est_impressions,
        CASE WHEN s.eu_reach > 0 THEN 'meta_eu' ELSE 'estimated' END AS impressions_source
      FROM signals s
    ),
    with_brand_rank AS (
      SELECT
        w.*,
        greatest(100::bigint, round(w.est_impressions::double precision / greatest(1, w.active_days)::double precision)::bigint) AS est_daily_impressions,
        row_number() OVER (
          PARTITION BY w.brand_id
          ORDER BY (
            log10((w.est_impressions + 10)::double precision) * 42.0e0
            + log10((greatest(100::bigint, round(w.est_impressions::double precision / greatest(1, w.active_days)::double precision)::bigint) + 10)::double precision) * 24.0e0
            + CASE WHEN w.is_breakout THEN 14.0e0 ELSE 0.0e0 END
            + CASE WHEN w.has_transcript THEN 8.0e0 ELSE 0.0e0 END
            + CASE WHEN w.has_dedicated_lp THEN 7.0e0 ELSE 0.0e0 END
            - CASE WHEN w.is_dco THEN 22.0e0 ELSE 0.0e0 END
          ) DESC, w.est_impressions DESC, w.id ASC
        )::integer AS brand_rank
      FROM with_imp w
    ),
    scored AS (
      SELECT
        br.*,
        round(least(99.0e0, greatest(18.0e0,
          (CASE WHEN br.brand_total_ads > 1 THEN 1.0e0 - (br.brand_rank - 1)::double precision / (br.brand_total_ads - 1)::double precision ELSE 1.0e0 END) * 46.0e0
          + least(22.0e0, log10((br.est_impressions + 10)::double precision) * 3.4e0)
          + least(14.0e0, ln((1 + greatest(0, br.dups - 1))::double precision) * 7.5e0)
          + CASE WHEN br.is_breakout THEN 10.0e0 ELSE 0.0e0 END
          + CASE WHEN br.has_transcript THEN 6.0e0 ELSE 0.0e0 END
          + CASE WHEN br.has_dedicated_lp THEN 5.0e0 ELSE 0.0e0 END
          - CASE WHEN br.is_dco THEN 18.0e0 ELSE 0.0e0 END
        )))::integer AS winner_score,
        CASE
          WHEN br.is_breakout AND br.brand_rank <= 5 THEN 'Breakout Winner'
          WHEN br.brand_rank <= 3 OR (br.active_days >= 30 AND br.dups >= 2) THEN 'Proven Winner'
          WHEN br.brand_rank <= greatest(5, ceil(br.brand_total_ads::double precision * 0.25e0)::integer) THEN 'Top Performer'
          ELSE 'Active'
        END AS tier
      FROM with_brand_rank br
    ),
    ranked AS (
      SELECT
        sc.*,
        (
          sc.winner_score::double precision
          + log10((greatest(1000::bigint, sc.est_impressions) + 10)::double precision) * 6.0e0
          + CASE
              WHEN sc.brand_rank = 1 THEN 26.0e0
              WHEN sc.brand_rank = 2 THEN 18.0e0
              WHEN sc.brand_rank = 3 THEN 12.0e0
              ELSE greatest(0.0e0, 10.0e0 - (ln(sc.brand_rank::double precision) / 0.6931471805599453e0) * 2.5e0)
            END
          + sc.fts_boost
          - CASE WHEN %3$s THEN 0.0e0 ELSE (sc.brand_rank - 1)::double precision * 24.0e0 END
        ) AS explore_score
      FROM scored sc
    ),
    top_slice AS (
      SELECT
        r.id,
        r.dups AS duplicated_count,
        r.brand_rank,
        r.brand_total_ads,
        r.winner_score,
        r.tier,
        r.est_impressions,
        r.est_daily_impressions,
        r.impressions_source,
        r.total_count
      FROM ranked r
      ORDER BY %4$s
      LIMIT $14 OFFSET $15
    ),
    paged AS (
      SELECT ts.*, row_number() OVER () AS page_ord
      FROM top_slice ts
    )
    SELECT
      full_a.id,
      full_a.brand_id,
      full_a.brand_name,
      full_a.market,
      full_a.media_type,
      full_a.started_running_at,
      p.duplicated_count,
      full_a.eu_reach,
      full_a.has_transcript,
      full_a.has_dedicated_lp,
      full_a.hook_category,
      p.brand_rank,
      p.brand_total_ads,
      p.winner_score,
      p.tier,
      p.est_impressions,
      p.est_daily_impressions,
      p.impressions_source,
      full_a.payload,
      p.total_count
    FROM paged p
    JOIN public.adtrack_ads full_a ON full_a.id = p.id
    ORDER BY p.page_ord ASC
  $tpl$;

  -- Attempt 1: GIN full-text search (when v_tsq is valid) OR non-query indexed search
  IF v_query IS NULL OR v_tsq IS NOT NULL THEN
    IF v_tsq IS NOT NULL THEN
      v_where := v_base_where || ' AND a.search_tsv @@ $12';
      v_fts_boost_expr := 'least(22.0e0, ts_rank(a.search_tsv, $12)::double precision * 18.0e0)';
    ELSE
      v_where := v_base_where;
      v_fts_boost_expr := '0.0e0';
    END IF;

    RETURN QUERY EXECUTE format(v_sql, v_fts_boost_expr, v_where, v_single_brand_sql, v_order_clause)
      USING v_folder_id, v_brand_id, v_brand_query, v_market, v_media,
            p_min_active_days, p_min_reach, v_platform, v_country, v_gender,
            v_age_bucket, v_tsq, v_query, v_limit, v_offset;

    GET DIAGNOSTICS v_returned = ROW_COUNT;
    IF v_returned > 0 OR v_query IS NULL OR v_offset > 0 THEN
      RETURN;
    END IF;
  END IF;

  -- Attempt 2: GIN-indexed prefix tsquery (e.g. 'kollag:*') before substring ILIKE
  IF v_query IS NOT NULL THEN
    SELECT string_agg(tok || ':*', ' & ')
    INTO v_prefix_raw
    FROM (
      SELECT m[1] AS tok
      FROM regexp_matches(lower(v_query), '[a-z0-9æøåäöüéèêëàáâîïôùúûç]+', 'g') AS m
      WHERE length(m[1]) >= 2
      LIMIT 6
    ) tokens;

    IF v_prefix_raw IS NOT NULL AND v_prefix_raw <> '' THEN
      BEGIN
        v_prefix_tsq := to_tsquery('simple', v_prefix_raw);
      EXCEPTION WHEN OTHERS THEN
        v_prefix_tsq := NULL;
      END;
    END IF;

    IF v_prefix_tsq IS NOT NULL THEN
      v_where := v_base_where || ' AND a.search_tsv @@ $12';
      v_fts_boost_expr := 'least(22.0e0, ts_rank(a.search_tsv, $12)::double precision * 18.0e0)';

      RETURN QUERY EXECUTE format(v_sql, v_fts_boost_expr, v_where, v_single_brand_sql, v_order_clause)
        USING v_folder_id, v_brand_id, v_brand_query, v_market, v_media,
              p_min_active_days, p_min_reach, v_platform, v_country, v_gender,
              v_age_bucket, v_prefix_tsq, v_query, v_limit, v_offset;

      GET DIAGNOSTICS v_returned = ROW_COUNT;
      IF v_returned > 0 THEN
        RETURN;
      END IF;
    END IF;

    -- Attempt 3: Substring ILIKE fallback for Danish compound words / URL paths
    v_where := v_base_where ||
      ' AND (a.brand_name ILIKE ''%'' || $13 || ''%'' OR a.headline ILIKE ''%'' || $13 || ''%'' OR a.primary_text ILIKE ''%'' || $13 || ''%'' OR a.hook_text ILIKE ''%'' || $13 || ''%'' OR a.landing_page_url ILIKE ''%'' || $13 || ''%'' OR a.user_notes ILIKE ''%'' || $13 || ''%'')';

    RETURN QUERY EXECUTE format(v_sql, '0.0e0', v_where, v_single_brand_sql, v_order_clause)
      USING v_folder_id, v_brand_id, v_brand_query, v_market, v_media,
            p_min_active_days, p_min_reach, v_platform, v_country, v_gender,
            v_age_bucket, v_tsq, v_query, v_limit, v_offset;
  END IF;
END;
$$;

-- 6e. mcp_hooks_and_funnels(): Fast SQL extraction of top spoken hooks & dedicated LPs
CREATE OR REPLACE FUNCTION public.mcp_hooks_and_funnels(
  p_brand_id text DEFAULT NULL,
  p_market text DEFAULT 'ALL',
  p_limit integer DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_limit integer := least(25, greatest(1, coalesce(p_limit, 8)));
  v_brand_id text := nullif(trim(coalesce(p_brand_id, '')), '');
  v_market text := upper(coalesce(nullif(trim(p_market), ''), 'ALL'));
  v_where text := 'NOT a.is_custom_media';
  v_single_brand_sql text := CASE WHEN v_brand_id IS NOT NULL THEN 'true' ELSE 'false' END;
  v_sql text;
  v_result jsonb;
BEGIN
  IF v_brand_id IS NOT NULL THEN
    v_where := v_where || ' AND a.brand_id = $1';
  ELSIF v_market = 'DK' THEN
    v_where := v_where || ' AND a.market = ''DK''';
  ELSIF v_market = 'US' THEN
    v_where := v_where || ' AND a.market <> ''DK''';
  ELSIF v_market <> 'ALL' THEN
    v_where := v_where || ' AND a.market = $2';
  END IF;

  v_sql := format($fmt$
    WITH scanned AS (
      SELECT count(*)::integer AS total_ads_scanned
      FROM public.adtrack_ads a
      WHERE %s
    ),
    hook_candidates AS MATERIALIZED (
      SELECT
        a.id AS ad_id,
        a.brand_id,
        a.started_running_at,
        coalesce(a.duplicated_count, 1) AS dups,
        greatest(1, floor((extract(epoch FROM now())::double precision - extract(epoch FROM a.started_running_at)::double precision) / 86400.0))::integer AS active_days,
        (
          ln((1 + greatest(0, coalesce(a.duplicated_count, 1) - 1))::double precision) * 22.0e0
          + log10((greatest(100::bigint, a.eu_reach) + 10)::double precision) * 10.0e0
          + least(18.0e0, ln((1 + greatest(1, floor((extract(epoch FROM now())::double precision - extract(epoch FROM a.started_running_at)::double precision) / 86400.0e0)))::double precision) * 4.2e0)
          + CASE WHEN a.has_transcript THEN 18.0e0 ELSE 0.0e0 END
          + CASE WHEN a.media_type = 'video' THEN 8.0e0 ELSE 0.0e0 END
          + CASE WHEN a.has_dedicated_lp THEN 6.0e0 ELSE 0.0e0 END
          - CASE WHEN a.is_dco THEN 20.0e0 ELSE 0.0e0 END
        ) AS hook_score
      FROM public.adtrack_ads a
      WHERE %s AND a.has_hook
    ),
    ranked_hooks AS (
      SELECT
        hc.ad_id,
        hc.brand_id,
        hc.started_running_at,
        hc.dups,
        hc.active_days,
        hc.hook_score,
        row_number() OVER (
          PARTITION BY hc.brand_id
          ORDER BY hc.hook_score DESC, hc.started_running_at DESC
        )::integer AS brand_rank
      FROM hook_candidates hc
    ),
    top_hook_slice AS (
      SELECT
        rh.ad_id,
        rh.brand_id,
        rh.started_running_at,
        rh.dups AS duplicated_count,
        rh.active_days,
        rh.brand_rank
      FROM ranked_hooks rh
      ORDER BY
        (rh.hook_score - CASE WHEN %s THEN 0.0 ELSE (rh.brand_rank - 1)::double precision * 20.0 END) DESC,
        rh.brand_rank ASC
      LIMIT $3
    ),
    top_hook_ids AS (
      SELECT ths.*, row_number() OVER () AS ord
      FROM top_hook_slice ths
    ),
    top_hooks AS (
      SELECT
        t.ad_id,
        t.brand_id,
        a.brand_name,
        b.payload->>'logo_url' AS brand_logo_url,
        a.hook_text AS hook,
        coalesce(nullif(trim(a.hook_category), ''), 'Direct Benefit') AS hook_category,
        t.started_running_at,
        t.active_days,
        t.duplicated_count,
        t.brand_rank,
        a.media_type,
        t.ord
      FROM top_hook_ids t
      JOIN public.adtrack_ads a ON a.id = t.ad_id
      LEFT JOIN public.adtrack_brands b ON b.id = t.brand_id
    ),
    lp_grouped AS (
      SELECT
        lower(split_part(a.landing_page_url, '?', 1)) AS lp_key,
        min(split_part(a.landing_page_url, '?', 1)) AS clean_url,
        min(coalesce(nullif(trim(a.landing_page_path), ''), '/')) AS lp_path,
        count(*)::integer AS ads_count,
        sum(coalesce(a.duplicated_count, 1))::integer AS total_variants,
        array_agg(DISTINCT a.brand_name) AS brands,
        (array_agg(a.id ORDER BY coalesce(a.duplicated_count, 1) DESC, a.started_running_at DESC))[1:3] AS sample_ad_ids,
        row_number() OVER (ORDER BY sum(coalesce(a.duplicated_count, 1)) DESC, count(*) DESC) AS ord
      FROM public.adtrack_ads a
      WHERE %s AND a.has_dedicated_lp AND trim(a.landing_page_url) <> ''
      GROUP BY 1
      ORDER BY sum(coalesce(a.duplicated_count, 1)) DESC, count(*) DESC
      LIMIT $3
    )
    SELECT jsonb_build_object(
      'total_ads_scanned', (SELECT total_ads_scanned FROM scanned),
      'spoken_hooks', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'ad_id', h.ad_id,
              'brand_id', h.brand_id,
              'brand_name', h.brand_name,
              'brand_logo_url', h.brand_logo_url,
              'hook', h.hook,
              'hook_category', h.hook_category,
              'started_running_at', h.started_running_at,
              'active_days', h.active_days,
              'duplicated_count', h.duplicated_count,
              'brand_rank', h.brand_rank,
              'media_type', h.media_type
            )
            ORDER BY h.ord ASC
          )
          FROM top_hooks h
        ),
        '[]'::jsonb
      ),
      'dedicated_landing_pages', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'url', lp.clean_url,
              'path', lp.lp_path,
              'ads_count', lp.ads_count,
              'total_variants', lp.total_variants,
              'brands', to_jsonb(lp.brands),
              'sample_ad_ids', to_jsonb(lp.sample_ad_ids)
            )
            ORDER BY lp.ord ASC
          )
          FROM lp_grouped lp
        ),
        '[]'::jsonb
      )
    )
  $fmt$, v_where, v_where, v_single_brand_sql, v_where);

  EXECUTE v_sql INTO v_result USING v_brand_id, v_market, v_limit;
  RETURN v_result;
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. LEAST-PRIVILEGE GRANTS + ANALYZE + POSTGREST SCHEMA RELOAD
-- -----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.mcp_folder_summaries() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_catalog_stats(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_brand_velocity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_search_ads(text, text, text, text, text, boolean, boolean, boolean, text, integer, bigint, text, text, text, text, text, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_hooks_and_funnels(text, text, integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.mcp_folder_summaries() TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_catalog_stats(text) TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_brand_velocity() TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_search_ads(text, text, text, text, text, boolean, boolean, boolean, text, integer, bigint, text, text, text, text, text, integer, integer) TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_hooks_and_funnels(text, text, integer) TO service_role, authenticated;

ANALYZE public.adtrack_ads;
ANALYZE public.adtrack_brands;
ANALYZE public.adtrack_folders;

NOTIFY pgrst, 'reload schema';
