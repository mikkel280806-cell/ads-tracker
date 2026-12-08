-- =============================================================================
-- Flake MCP Subfolder Support Migration
-- Upgrades:
--   1. mcp_folder_summaries() -> returns parent_id, child_folders_count,
--      saved_ads_count (direct), total_ads_count (including descendants), and
--      preview_ads (from folder + descendants).
--   2. mcp_search_ads(..., p_include_subfolders boolean DEFAULT false) ->
--      recursively resolves descendant folders when p_include_subfolders = true.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.mcp_folder_summaries()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH RECURSIVE descendants AS (
    SELECT
      f.id AS root_id,
      f.id AS descendant_id,
      ARRAY[f.id]::text[] AS visited
    FROM public.adtrack_folders f

    UNION ALL

    SELECT
      d.root_id,
      c.id AS descendant_id,
      d.visited || c.id
    FROM descendants d
    JOIN public.adtrack_folders c
      ON c.parent_id = d.descendant_id
     AND NOT (c.id = ANY(d.visited))
  ),
  descendant_arrays AS (
    SELECT
      root_id,
      array_agg(DISTINCT descendant_id) AS subtree_ids
    FROM descendants
    GROUP BY root_id
  ),
  child_counts AS (
    SELECT
      parent_id,
      count(*)::integer AS child_cnt
    FROM public.adtrack_folders
    WHERE parent_id IS NOT NULL
    GROUP BY parent_id
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', f.id,
        'name', f.name,
        'description', f.description,
        'accent_color', f.accent_color,
        'parent_id', f.parent_id,
        'created_at', f.created_at,
        'child_folders_count', coalesce(cc.child_cnt, 0),
        'saved_ads_count', coalesce(direct_stats.cnt, 0),
        'total_ads_count', coalesce(total_stats.cnt, 0),
        'preview_ads', coalesce(previews.items, '[]'::jsonb)
      )
      ORDER BY f.created_at ASC
    ),
    '[]'::jsonb
  )
  FROM public.adtrack_folders f
  LEFT JOIN child_counts cc ON cc.parent_id = f.id
  LEFT JOIN descendant_arrays da ON da.root_id = f.id
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS cnt
    FROM public.adtrack_ads a
    WHERE a.board_ids @> ARRAY[f.id]
  ) direct_stats ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS cnt
    FROM public.adtrack_ads a
    WHERE a.board_ids && coalesce(da.subtree_ids, ARRAY[f.id]::text[])
  ) total_stats ON true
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
      WHERE a.board_ids && coalesce(da.subtree_ids, ARRAY[f.id]::text[])
      ORDER BY a.started_running_at DESC
      LIMIT 3
    ) p
  ) previews ON true;
$$;

DROP FUNCTION IF EXISTS public.mcp_search_ads(
  text, text, text, text, text, boolean, boolean, boolean, text,
  integer, bigint, text, text, text, text, text, integer, integer
);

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
  p_offset integer DEFAULT 0,
  p_include_subfolders boolean DEFAULT false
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
  v_folder_ids text[] := NULL;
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
    IF coalesce(p_include_subfolders, false) THEN
      WITH RECURSIVE folder_tree AS (
        SELECT f.id, ARRAY[f.id]::text[] AS visited
        FROM public.adtrack_folders f
        WHERE f.id = v_folder_id

        UNION ALL

        SELECT c.id, ft.visited || c.id
        FROM folder_tree ft
        JOIN public.adtrack_folders c
          ON c.parent_id = ft.id
         AND NOT (c.id = ANY(ft.visited))
      )
      SELECT array_agg(DISTINCT ft.id) INTO v_folder_ids FROM folder_tree ft;
    END IF;

    IF v_folder_ids IS NULL OR array_length(v_folder_ids, 1) IS NULL THEN
      v_folder_ids := ARRAY[v_folder_id]::text[];
    END IF;

    v_base_where := v_base_where || ' AND a.board_ids && $1::text[]';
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
      USING v_folder_ids, v_brand_id, v_brand_query, v_market, v_media,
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
        USING v_folder_ids, v_brand_id, v_brand_query, v_market, v_media,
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
      USING v_folder_ids, v_brand_id, v_brand_query, v_market, v_media,
            p_min_active_days, p_min_reach, v_platform, v_country, v_gender,
            v_age_bucket, v_tsq, v_query, v_limit, v_offset;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mcp_folder_summaries() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mcp_search_ads(
  text, text, text, text, text, boolean, boolean, boolean, text,
  integer, bigint, text, text, text, text, text, integer, integer, boolean
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.mcp_folder_summaries() TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_search_ads(
  text, text, text, text, text, boolean, boolean, boolean, text,
  integer, bigint, text, text, text, text, text, integer, integer, boolean
) TO service_role, authenticated;
